// SPDX-License-Identifier: AGPL-3.0-only

import { canonicalTimeframe, formatTimeframe, timeframeSeconds, type ParsedTimeframe } from '../timeframe';
import type { ExecutionBudget } from '../security/ExecutionBudget';
import { PineRuntimeError } from '../errors/PineRuntimeError';

/** Request parameters passed to a host {@link MarketTimeSource}. */
export interface MarketTimeRequest extends MarketTimeRange {
    tickerId: string;
    session?: string;
    timeframe: string;
    signal?: AbortSignal;
}

/** Half-open range `[from, to)` in the raw chart candle open-time key space. */
export interface MarketTimeRange {
    from: number;
    to: number;
}

/** Mapping from a raw chart key window `[from, to)` to a UTC-midnight exchange trading day. */
export interface MarketTradingDay extends MarketTimeRange {
    tradingDay: number;
}

/** Mapping from a raw chart key window `[from, to)` to a higher-timeframe period's true open/close times. */
export interface MarketTimePeriod extends MarketTimeRange {
    openTime: number;
    closeTime: number;
}

/** Authoritative half-open `coverage` ranges and non-overlapping `windows` in raw key space. */
export interface MarketTimeCoverage<T> {
    coverage: readonly MarketTimeRange[];
    windows: readonly T[];
}

/** Host-provided calendar snapshot for trading days and/or higher-timeframe periods. */
export interface MarketTimeSnapshot {
    tradingDays?: MarketTimeCoverage<MarketTradingDay>;
    periods?: Readonly<Record<string, MarketTimeCoverage<MarketTimePeriod>>>;
}

/** Async callback resolving host exchange calendars for a dataset and raw key range. */
export type MarketTimeSource = (request: MarketTimeRequest) => Promise<MarketTimeSnapshot | undefined>;

interface IndexedCoverage<T extends MarketTimeRange> {
    coverage: MarketTimeRange[];
    windows: T[];
    covHint: number;
    winHint: number;
}

function _invalidSnapshot(message: string): PineRuntimeError {
    return new PineRuntimeError(`Invalid market-time snapshot: ${message}`, 'request.market_time', 'PROVIDER_FAILURE');
}

function _isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function _validateRange(range: unknown, label: string): MarketTimeRange {
    if (!_isPlainObject(range)) throw _invalidSnapshot(`${label} must be an object`);
    const from = range.from;
    const to = range.to;
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isFinite(from) || !Number.isFinite(to) || !(from < to)) {
        throw _invalidSnapshot(`${label} requires finite from < to`);
    }
    return { from, to };
}

function _validateTradingDay(window: unknown): MarketTradingDay {
    const { from, to } = _validateRange(window, 'tradingDays window');
    const tradingDay = (window as Record<string, unknown>).tradingDay;
    if (typeof tradingDay !== 'number' || !Number.isFinite(tradingDay)) {
        throw _invalidSnapshot('tradingDays window requires finite tradingDay');
    }
    return { from, to, tradingDay };
}

function _validatePeriod(window: unknown, tfKey: string): MarketTimePeriod {
    const { from, to } = _validateRange(window, `periods["${tfKey}"] window`);
    const openTime = (window as Record<string, unknown>).openTime;
    const closeTime = (window as Record<string, unknown>).closeTime;
    if (typeof openTime !== 'number' || !Number.isFinite(openTime) || typeof closeTime !== 'number' || !Number.isFinite(closeTime)) {
        throw _invalidSnapshot(`periods["${tfKey}"] window requires finite openTime and closeTime`);
    }
    return { from, to, openTime, closeTime };
}

function _validateCoverage<T extends MarketTimeRange>(
    input: unknown,
    label: string,
    validateWindow: (window: unknown) => T,
): { coverage: MarketTimeRange[]; windows: T[] } {
    if (!_isPlainObject(input) || !Array.isArray(input.coverage) || !Array.isArray(input.windows)) {
        throw _invalidSnapshot(`${label} requires coverage and windows arrays`);
    }
    const coverage = input.coverage.map((range) => _validateRange(range, `${label} coverage range`));
    const windows = input.windows.map((window) => validateWindow(window)).sort((a, b) => a.from - b.from);
    for (let i = 1; i < windows.length; i++) {
        if (windows[i - 1].to > windows[i].from) {
            throw _invalidSnapshot(`${label} windows must not overlap`);
        }
    }
    return { coverage, windows };
}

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

function _lookupIndex(ranges: readonly MarketTimeRange[], key: number, hint: number): number {
    const len = ranges.length;
    if (len === 0) return -1;
    if (hint >= 0 && hint < len) {
        const current = ranges[hint];
        if (current.from <= key && key < current.to) return hint;
        if (key >= current.to) {
            const next = hint + 1;
            if (next < len && ranges[next].from <= key && key < ranges[next].to) return next;
        } else {
            const prev = hint - 1;
            if (prev >= 0 && ranges[prev].from <= key && key < ranges[prev].to) return prev;
        }
    }
    return _containingIndex(ranges, key);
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

function _mergeCoverage<T extends MarketTimeRange>(
    old: IndexedCoverage<T> | undefined,
    next: { coverage: MarketTimeRange[]; windows: T[] },
    label: string,
): IndexedCoverage<T> {
    const windows = new Map((old?.windows ?? []).map((window) => [window.from, window]));
    for (const window of next.windows) windows.set(window.from, { ...window });
    const sorted = Array.from(windows.values()).sort((a, b) => a.from - b.from);
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i - 1].to > sorted[i].from) {
            throw _invalidSnapshot(`merged ${label} windows must not overlap`);
        }
    }
    return {
        coverage: _mergeRanges(old?.coverage ?? [], next.coverage),
        windows: sorted,
        covHint: 0,
        winHint: 0,
    };
}

function _isValidRawKey(key: number): boolean {
    return typeof key === 'number' && Number.isFinite(key) && Number.isFinite(key + 1) && key + 1 > key;
}

/** One dataset's host market-time data, shared by all of its time built-ins. */
export class MarketTimeCache {
    private _tradingDays?: IndexedCoverage<MarketTradingDay>;
    private _periods = new Map<string, IndexedCoverage<MarketTimePeriod>>();
    private _requested: MarketTimeRange[] = [];
    private _pending?: Promise<void>;

    constructor(public readonly source: MarketTimeSource) {}

    tradingDay(key: number): number | undefined {
        const days = this._tradingDays;
        if (!days) return undefined;
        if (!Number.isFinite(key)) return NaN;
        const covIndex = _lookupIndex(days.coverage, key, days.covHint);
        if (covIndex < 0) return NaN;
        days.covHint = covIndex;
        const winIndex = _lookupIndex(days.windows, key, days.winHint);
        if (winIndex < 0) return NaN;
        days.winHint = winIndex;
        return days.windows[winIndex].tradingDay;
    }

    // undefined selects the legacy calculation. null means the host owns the
    // target timeframe, but has no answer for this chart key or offset.
    period(chart: ParsedTimeframe | null, target: ParsedTimeframe, key: number, barsBack = 0): MarketTimePeriod | null | undefined {
        if (!chart || timeframeSeconds(target) <= timeframeSeconds(chart)) return undefined;
        const periods = this._periods.get(formatTimeframe(target));
        if (!periods) return undefined;
        if (!Number.isFinite(key) || !Number.isInteger(barsBack)) return null;
        const covIndex = _lookupIndex(periods.coverage, key, periods.covHint);
        if (covIndex < 0) return null;
        periods.covHint = covIndex;
        const winIndex = _lookupIndex(periods.windows, key, periods.winHint);
        if (winIndex < 0) return null;
        periods.winHint = winIndex;
        const targetIndex = winIndex - barsBack;
        if (targetIndex < 0 || targetIndex >= periods.windows.length) return null;
        const window = periods.windows[targetIndex];
        if (barsBack !== 0) {
            const cov = periods.coverage[covIndex];
            // A target window must belong to the same contiguous coverage span;
            // never step silently across an uncovered gap.
            if (!(window.to > cov.from && window.from < cov.to)) return null;
        }
        return window;
    }

    async load(identity: Omit<MarketTimeRequest, 'from' | 'to' | 'signal'>, keys: readonly number[], budget: ExecutionBudget): Promise<void> {
        // Wait for any in-flight load without propagating another caller's error.
        while (this._pending) await this._pending.catch(() => {});
        const capabilities = Array.from(this._periods.values(), ({ coverage }) => coverage);
        if (this._tradingDays) capabilities.push(this._tradingDays.coverage);
        let from = Infinity;
        let last = -Infinity;
        for (const key of keys) {
            if (!_isValidRawKey(key) || _containingIndex(this._requested, key) >= 0) continue;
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
                Promise.resolve().then(() => this.source({ ...request, signal: controller.signal })).then(resolve, reject);
            });
            budget.checkProviderInterruption();
            if (snapshot === undefined) return;
            if (!_isPlainObject(snapshot)) throw _invalidSnapshot('snapshot must be an object or undefined');

            // Stage and validate the entire snapshot before committing to cache.
            const nextTradingDays = snapshot.tradingDays !== undefined
                ? _mergeCoverage(this._tradingDays, _validateCoverage(snapshot.tradingDays, 'tradingDays', _validateTradingDay), 'tradingDays')
                : this._tradingDays;

            const nextPeriods = new Map(this._periods);
            if (snapshot.periods !== undefined) {
                if (!_isPlainObject(snapshot.periods)) throw _invalidSnapshot('periods must be a plain object');
                for (const [key, periods] of Object.entries(snapshot.periods)) {
                    const timeframe = canonicalTimeframe(key);
                    if (!timeframe) throw _invalidSnapshot(`unrecognized period timeframe "${key}"`);
                    const validated = _validateCoverage(periods, `periods["${key}"]`, (w) => _validatePeriod(w, key));
                    nextPeriods.set(timeframe, _mergeCoverage(nextPeriods.get(timeframe), validated, `periods["${timeframe}"]`));
                }
            }

            this._tradingDays = nextTradingDays;
            this._periods = nextPeriods;
        } catch (error) {
            if (error instanceof PineRuntimeError) throw error;
            throw new PineRuntimeError(`Market-time source failed: ${error instanceof Error ? error.message : String(error)}`, 'request.market_time', 'PROVIDER_FAILURE');
        } finally {
            if (timer !== undefined) clearTimeout(timer);
            parent.removeEventListener('abort', abort);
        }
    }
}

interface ContextMarketTimeBinding {
    cache: MarketTimeCache;
    shared: Map<string, MarketTimeCache>;
}

const contextMarketTimeBindings = new WeakMap<object, ContextMarketTimeBinding>();

export function marketTimeCacheKey(tickerId: string, session: string | undefined, timeframe: string | undefined): string {
    return JSON.stringify([tickerId, session ?? null, canonicalTimeframe(timeframe) ?? timeframe ?? '']);
}

export function setContextMarketTime(context: object, cache: MarketTimeCache, shared: Map<string, MarketTimeCache>): void {
    contextMarketTimeBindings.set(context, { cache, shared });
}

export function getContextMarketTime(context: object): MarketTimeCache | undefined {
    return contextMarketTimeBindings.get(context)?.cache;
}

export function resolveSecondaryMarketTime(
    parentContext: object,
    tickerId: string,
    session: string | undefined,
    timeframe: string | undefined,
): { cache: MarketTimeCache; shared: Map<string, MarketTimeCache> } | undefined {
    const binding = contextMarketTimeBindings.get(parentContext);
    if (!binding) return undefined;
    const key = marketTimeCacheKey(tickerId, session, timeframe);
    let cache = binding.shared.get(key);
    if (!cache) {
        cache = new MarketTimeCache(binding.cache.source);
        binding.shared.set(key, cache);
    }
    return { cache, shared: binding.shared };
}
