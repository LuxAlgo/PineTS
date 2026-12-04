// SPDX-License-Identifier: AGPL-3.0-only

import { canonicalTimeframe, formatTimeframe, timeframeSeconds, type ParsedTimeframe } from '../timeframe';
import type { ExecutionBudget } from '../security/ExecutionBudget';
import { PineRuntimeError } from '../errors/PineRuntimeError';

export interface MarketTimeRequest extends MarketTimeRange {
    tickerId: string;
    session?: string;
    timeframe: string;
    signal?: AbortSignal;
}

/** Half-open range in the raw chart candle open-time key space. */
export interface MarketTimeRange {
    from: number;
    to: number;
}

export interface MarketTradingDay extends MarketTimeRange {
    tradingDay: number;
}

export interface MarketTimePeriod extends MarketTimeRange {
    openTime: number;
    closeTime: number;
}

export interface MarketTimeCoverage<T> {
    coverage: readonly MarketTimeRange[];
    windows: readonly T[];
}

export interface MarketTimeSnapshot {
    tradingDays?: MarketTimeCoverage<MarketTradingDay>;
    periods?: Readonly<Record<string, MarketTimeCoverage<MarketTimePeriod>>>;
}

export type MarketTimeSource = (request: MarketTimeRequest) => Promise<MarketTimeSnapshot | undefined>;

function _containingIndex(ranges: readonly MarketTimeRange[], key: number): number {
    let low = 0;
    let high = ranges.length;
    while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (ranges[mid].from <= key) low = mid + 1;
        else high = mid;
    }
    return low > 0 && key < ranges[low - 1].to ? low - 1 : -1;
}

function _mergeRanges(left: readonly MarketTimeRange[], right: readonly MarketTimeRange[]): MarketTimeRange[] {
    const merged: MarketTimeRange[] = [];
    for (const range of [...left, ...right].sort((a, b) => a.from - b.from)) {
        const last = merged[merged.length - 1];
        if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
        else merged.push({ ...range });
    }
    return merged;
}

function _mergeCoverage<T extends MarketTimeRange>(old: MarketTimeCoverage<T> | undefined, next: MarketTimeCoverage<T>): MarketTimeCoverage<T> {
    const windows = new Map((old?.windows ?? []).map((window) => [window.from, window]));
    for (const window of next.windows) windows.set(window.from, { ...window });
    return {
        coverage: _mergeRanges(old?.coverage ?? [], next.coverage),
        windows: Array.from(windows.values()).sort((a, b) => a.from - b.from),
    };
}

/** One dataset's host market-time data, shared by all of its time built-ins. */
export class MarketTimeCache {
    private _tradingDays?: MarketTimeCoverage<MarketTradingDay>;
    private _periods = new Map<string, MarketTimeCoverage<MarketTimePeriod>>();
    private _requested: MarketTimeRange[] = [];
    private _pending?: Promise<void>;

    constructor(public readonly source: MarketTimeSource) {}

    tradingDay(key: number): number | undefined {
        const days = this._tradingDays;
        if (!days) return undefined;
        if (_containingIndex(days.coverage, key) < 0) return NaN;
        return days.windows[_containingIndex(days.windows, key)]?.tradingDay ?? NaN;
    }

    // undefined selects the legacy calculation. null means the host owns the
    // target timeframe, but has no answer for this chart key or offset.
    period(chart: ParsedTimeframe | null, target: ParsedTimeframe, key: number, barsBack = 0): MarketTimePeriod | null | undefined {
        if (!chart || timeframeSeconds(target) <= timeframeSeconds(chart)) return undefined;
        const periods = this._periods.get(formatTimeframe(target));
        if (!periods) return undefined;
        if (_containingIndex(periods.coverage, key) < 0) return null;
        const index = _containingIndex(periods.windows, key);
        return index < 0 ? null : periods.windows[index - barsBack] ?? null;
    }

    async load(identity: Omit<MarketTimeRequest, 'from' | 'to' | 'signal'>, keys: readonly number[], budget: ExecutionBudget): Promise<void> {
        while (this._pending) await this._pending;
        const capabilities = Array.from(this._periods.values(), ({ coverage }) => coverage);
        if (this._tradingDays) capabilities.push(this._tradingDays.coverage);
        let from = Infinity;
        let last = -Infinity;
        for (const key of keys) {
            if (!Number.isFinite(key) || _containingIndex(this._requested, key) >= 0) continue;
            if (capabilities.length && capabilities.every((ranges) => _containingIndex(ranges, key) >= 0)) continue;
            from = Math.min(from, key);
            last = Math.max(last, key);
        }
        if (from > last) return;
        const range = { from, to: last + 1 };

        const load = async () => {
            await this._fetch({ ...identity, ...range }, budget);
            // Remember attempted ranges as well as covered ranges. A negative
            // answer must not make a live tick fetch the same raw key again.
            this._requested = _mergeRanges(this._requested, [range]);
        };
        this._pending = load();
        try {
            await this._pending;
        } finally {
            this._pending = undefined;
        }
    }

    private async _fetch(request: MarketTimeRequest, budget: ExecutionBudget): Promise<void> {
        budget.chargeProviderCall();
        const parent = budget.providerSignal;
        const controller = new AbortController();
        const abort = () => controller.abort();
        parent.addEventListener('abort', abort, { once: true });
        const deadline = budget.providerDeadline;
        const remaining = deadline === undefined ? Infinity : deadline - Date.now();
        const timer = remaining <= 2_147_483_647 ? setTimeout(abort, Math.max(0, remaining)) : undefined;
        try {
            const snapshot = await new Promise<MarketTimeSnapshot | undefined>((resolve, reject) => {
                controller.signal.addEventListener('abort', () => {
                    try {
                        budget.checkProviderInterruption();
                    } catch (error) {
                        reject(error);
                        return;
                    }
                    reject(new PineRuntimeError('Script execution deadline exceeded.', 'execution.deadline', 'DEADLINE_EXCEEDED'));
                }, { once: true });
                this.source({ ...request, signal: controller.signal }).then(resolve, reject);
            });
            budget.checkProviderInterruption();
            if (snapshot?.tradingDays) this._tradingDays = _mergeCoverage(this._tradingDays, snapshot.tradingDays);
            for (const [key, periods] of Object.entries(snapshot?.periods ?? {})) {
                const timeframe = canonicalTimeframe(key);
                if (timeframe) this._periods.set(timeframe, _mergeCoverage(this._periods.get(timeframe), periods));
            }
        } catch (error) {
            if (error instanceof PineRuntimeError) throw error;
            throw new PineRuntimeError(`Market-time source failed: ${error instanceof Error ? error.message : String(error)}`, 'request.market_time', 'PROVIDER_FAILURE');
        } finally {
            if (timer !== undefined) clearTimeout(timer);
            parent.removeEventListener('abort', abort);
        }
    }
}
