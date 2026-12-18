// SPDX-License-Identifier: AGPL-3.0-only

import { Series } from '../Series';
import { PineTypeObject } from './PineTypeObject';
import { extractCallsiteId, parseArgsForPineParams } from './utils';
import { spreadNamedArgs } from './namedArgs';
import type { IndicatorOptions, PlotCharOptions } from '../types/PineTypes';
import { silentInSecondary } from './silentInSecondary';
import { validateDrawingOptions } from './drawingPolicy';
import { alertsFireOnBar, pushAlert } from './alertEvents';

//prettier-ignore
const TIMESTAMP_SIGNATURES = [
    // timestamp(dateString)
    ['dateString'],
    // timestamp(year, month, day, hour, minute, second)
    ['year', 'month', 'day', 'hour', 'minute', 'second'],
    // timestamp(timezone, year, month, day, hour, minute, second)
    ['timezone', 'year', 'month', 'day', 'hour', 'minute', 'second'],
];

//prettier-ignore
const TIMESTAMP_ARGS_TYPES = {
    dateString: 'string',
    timezone: 'string',
    year: 'number', month: 'number', day: 'number',
    hour: 'number', minute: 'number', second: 'number',
};

const INDICATOR_SIGNATURE = [
    'title',
    'shorttitle',
    'overlay',
    'format',
    'precision',
    'scale',
    'max_bars_back',
    'timeframe',
    'timeframe_gaps',
    'explicit_plot_zorder',
    'max_lines_count',
    'max_labels_count',
    'max_boxes_count',
    'calc_bars_count',
    'max_polylines_count',
    'dynamic_requests',
    'behind_chart',
];
const INDICATOR_ARGS_TYPES = {
    title: 'string',
    shorttitle: 'string',
    overlay: 'boolean',
    format: 'string',
    precision: 'number',
    scale: 'string', ////TODO : handle enums types
    max_bars_back: 'number',
    timeframe: 'string',
    timeframe_gaps: 'boolean',
    explicit_plot_zorder: 'boolean',
    max_lines_count: 'number',
    max_labels_count: 'number',
    max_boxes_count: 'number',
    calc_bars_count: 'number',
    max_polylines_count: 'number',
    dynamic_requests: 'boolean',
    behind_chart: 'boolean',
};

export function parseIndicatorOptions(args: any[]): Partial<IndicatorOptions> {
    return parseArgsForPineParams<Partial<IndicatorOptions>>(args, INDICATOR_SIGNATURE, INDICATOR_ARGS_TYPES);
}

const LIBRARY_SIGNATURE = ['title', 'overlay', 'dynamic_requests'];
const LIBRARY_ARGS_TYPES = { title: 'string', overlay: 'boolean', dynamic_requests: 'boolean' };

// 16-entry zero-allocation ring cache for `_timestampFromComponents` (power of 2).
const TS_CACHE_SIZE = 16;
const _tsCacheTz: string[] = new Array(TS_CACHE_SIZE).fill('');
const _tsCacheY: number[] = new Array(TS_CACHE_SIZE).fill(NaN);
const _tsCacheM: number[] = new Array(TS_CACHE_SIZE).fill(NaN);
const _tsCacheD: number[] = new Array(TS_CACHE_SIZE).fill(NaN);
const _tsCacheH: number[] = new Array(TS_CACHE_SIZE).fill(NaN);
const _tsCacheMin: number[] = new Array(TS_CACHE_SIZE).fill(NaN);
const _tsCacheS: number[] = new Array(TS_CACHE_SIZE).fill(NaN);
const _tsCacheVal: number[] = new Array(TS_CACHE_SIZE).fill(NaN);
let _tsCacheNext = 0;

/**
 * NAHelper implements the dual-use `na` identifier.
 * - Bare `na` → `na.__value` → NaN
 * - `na(x)` → `na.any(x)` → checks if x is NaN
 */
export class NAHelper {
    get __value() {
        return NaN;
    }

    param(source: any, index: number = 0) {
        return Series.from(source).get(index);
    }

    any(series: any) {
        // Pine Script function defaults like `param = na` get transpiled to JS
        // `param = na`, where `na` is this NAHelper instance. When the caller
        // omits the argument, the parameter ends up holding the helper itself
        // — which must be recognised as NA, not as a regular object.
        if (series instanceof NAHelper) return true;
        const val = Series.from(series).get(0);
        if (val instanceof NAHelper) return true;
        // null/undefined are always na
        if (val === null || val === undefined) return true;
        // For numbers, check NaN (Pine Script na for numeric types)
        if (typeof val === 'number') return val !== val;
        // The na string is the empty string: na("") is true on TradingView.
        if (val === '') return true;
        // A deleted drawing (line, label, box, linefill, polyline, table) is na.
        if (typeof val === 'object' && val._deleted === true) return true;
        // Other objects (arrays, UDTs, etc.) and other strings are never na
        return false;
    }
}

/**
 * Alert frequency constants (Pine Script alert.freq_* values, as TradingView prints them).
 */
export const ALERT_FREQ = {
    freq_all: 'all',
    freq_once_per_bar: 'once_per_bar',
    freq_once_per_bar_close: 'once_per_bar_close',
};

const ALERT_PARAMS = ['message', 'freq'];
const ALERTCONDITION_PARAMS = ['condition', 'title', 'message'];

/**
 * AlertHelper implements the dual-use `alert` identifier.
 * - `alert(msg, freq)` → `alert.any(msg, freq, {__callsiteId})` — fires an alert event
 * - `alert.freq_once_per_bar` → frequency constant
 *
 * Each `alert()` call site gets a stable ID (`alert_0`, `alert_1`, ...)
 * injected by the transpiler at compile time via `__callsiteId`. This ensures
 * per-callsite frequency gating works correctly even when live bars are
 * re-executed or when alert() calls are inside conditional branches.
 */
export class AlertHelper {
    /**
     * Per-callsite, per-bar frequency gating.
     * Key: `${callsiteId}:${barIdx}`, tracks which (callsite, bar) pairs have fired.
     */
    private _firedKeys: Set<string> = new Set();

    /** Fallback counter for PineTS-syntax (non-transpiled) calls without __callsiteId. */
    private _fallbackCounter: number = 0;
    private _fallbackLastExecTick: number = -1;

    constructor(private context: any) {}

    // Pine Script alert.freq_* constants
    get freq_all() { return ALERT_FREQ.freq_all; }
    get freq_once_per_bar() { return ALERT_FREQ.freq_once_per_bar; }
    get freq_once_per_bar_close() { return ALERT_FREQ.freq_once_per_bar_close; }

    param(source: any, _index?: number, _id?: string) {
        return Series.from(source).get(0);
    }

    @silentInSecondary
    any(...args: any[]): void {
        const injectedCallsiteId = extractCallsiteId(args);
        const [message, freq] = spreadNamedArgs(args, ALERT_PARAMS);
        const msg = Series.from(message).get(0);
        // Earlier PineTS versions used 'alert.freq_all', ...: accept those strings too.
        const given = freq ? Series.from(freq).get(0) : ALERT_FREQ.freq_once_per_bar;
        const f = typeof given === 'string' && given.startsWith('alert.freq_') ? given.slice('alert.freq_'.length) : given;

        // Extract callsite ID: from transpiler-injected __callsiteId, or fallback counter
        let callsiteId: string;
        if (injectedCallsiteId) {
            callsiteId = injectedCallsiteId;
        } else {
            const execTick = this.context._execTick || 0;
            if (execTick !== this._fallbackLastExecTick) {
                this._fallbackCounter = 0;
                this._fallbackLastExecTick = execTick;
            }
            callsiteId = `alert_${this._fallbackCounter++}`;
        }

        const barIdx = this.context.idx;
        if (!alertsFireOnBar(this.context)) return;

        // A strategy runs on the bar's close unless calc_on_every_tick: every alert() call then
        // triggers as alert.freq_once_per_bar_close, whatever its `freq` (Pine User Manual, Alerts).
        const strategy = this.context.strategy;
        const effective = strategy && strategy.config?.calc_on_every_tick !== true ? ALERT_FREQ.freq_once_per_bar_close : f;

        // Per-callsite frequency gating
        const gateKey = `${callsiteId}:${barIdx}`;

        if (effective === ALERT_FREQ.freq_once_per_bar) {
            if (this._firedKeys.has(gateKey)) return;
            this._firedKeys.add(gateKey);
        } else if (effective === ALERT_FREQ.freq_once_per_bar_close) {
            // The executions of a calc_on_order_fills strategy after a fill inside the bar are not
            // the bar's closing iteration.
            if (this.context._fillPointPrice !== undefined) return;
            const isConfirmed = this.context.pine?.barstate?.isconfirmed ?? true;
            if (!isConfirmed) return;
            if (this._firedKeys.has(gateKey)) return;
            this._firedKeys.add(gateKey);
        }
        // freq_all: no gating, fire every call

        pushAlert(this.context, {
            type: 'alert',
            id: callsiteId,
            message: msg,
            freq: effective,
            bar_index: barIdx,
            time: this.context.data.openTime?.data?.[barIdx] ?? 0,
        });
    }
}

export class Core {
    constructor(private context: any) {}
    private extractPlotOptions(options: PlotCharOptions) {
        const _options: any = {};
        for (let key in options) {
            _options[key] = Series.from(options[key]).get(0);
        }
        return _options;
    }
    indicator(...args) {
        // The transpiler wraps every positional arg with `$.param(...)`, which
        // promotes booleans / numbers to a `Series` instance (strings and
        // objects pass through as-is). Multi-signature matching in
        // `parseArgsForPineParams` then fails the `boolean` / `number` type
        // checks because a Series is neither — so `overlay=true`,
        // `precision=N`, etc. silently drop back to defaults. Unwrap any
        // Series here to expose the underlying scalar.
        const unwrapped = args.map(a => a instanceof Series ? a.get(0) : a);
        const options = parseIndicatorOptions(unwrapped);

        const defaults = {
            title: '',
            shorttitle: '',
            overlay: false,
            format: 'inherit',
            precision: 10,
            scale: 'points',
            max_bars_back: 0,
            timeframe: '',
            timeframe_gaps: true,
            explicit_plot_zorder: false,
            max_lines_count: 50,
            max_labels_count: 50,
            max_boxes_count: 50,
            calc_bars_count: 0,
            max_polylines_count: 50,
            dynamic_requests: false,
            behind_chart: true,
        };
        //TODO : most of these values are not actually used by PineTS, future work should be done to implement them
        // Layer order: spec defaults ← source call args ← user .prop overrides (latest wins).
        const resolved = { ...defaults, ...options, ...(this.context._propOverrides ?? {}) };
        validateDrawingOptions(resolved);
        this.context.indicator = resolved;
        return this.context.indicator;
    }

    // A library run on its own executes its global code, as an indicator would.
    library(...args) {
        const unwrapped = args.map((a) => (a instanceof Series ? a.get(0) : a));
        return this.indicator(parseArgsForPineParams<Partial<IndicatorOptions>>(unwrapped, LIBRARY_SIGNATURE, LIBRARY_ARGS_TYPES));
    }

    get bar_index() {
        return this.context.idx;
    }

    na(series: any) {
        const val = Series.from(series).get(0);
        // The na string is the empty string: na("") is true on TradingView. A deleted drawing is na.
        return val === null || val === undefined || val === '' || (typeof val === 'number' && isNaN(val)) || (typeof val === 'object' && val._deleted === true);
    }
    nz(series: any, replacement: number = 0) {
        const val = Series.from(series).get(0);
        const rep = Series.from(replacement).get(0);
        return (val === null || val === undefined || (typeof val === 'number' && isNaN(val))) ? rep : val;
    }
    fixnan(series: any, callsite?: string) {
        // fixnan carries the last non-na value seen by its own call site, so a call inside a
        // conditional block only knows the bars on which the block ran.
        if (typeof callsite === 'string') {
            const val = Series.from(series).get(0);
            const isNa = val === null || val === undefined || (typeof val === 'number' && isNaN(val));
            const taState = (this.context.taState ??= {});
            const key = `fixnan:${this.context.peekId?.() ?? ''}|${callsite}`;
            const state = (taState[key] ??= { idx: -1, committed: NaN, current: NaN });
            if (this.context.idx > state.idx) {
                state.committed = state.current;
                state.idx = this.context.idx;
            }
            state.current = isNa ? state.committed : val;
            return state.current;
        }
        const _s = Series.from(series);
        for (let i = 0; i < _s.length; i++) {
            const val = _s.get(i);
            // `isNaN('#FF0000')` is true, so colors need an explicit na test.
            if (val != null && !(typeof val === 'number' && isNaN(val))) {
                return val;
            }
        }
        return NaN;
    }

    private _acCounter: number = 0;
    private _acLastExecTick: number = -1;
    /** Per-callsite, per-bar dedup for alertcondition (prevents duplicate fires on live re-execution). */
    private _acFiredKeys: Set<string> = new Set();

    @silentInSecondary
    alertcondition(...args: any[]) {
        const [condition, title, message] = spreadNamedArgs(args, ALERTCONDITION_PARAMS);
        const cond = Series.from(condition).get(0);

        const barIdx = this.context.idx;

        // Reset counter each time a bar starts executing (including re-executions).
        // _execTick is incremented by _executeIterations at the start of each bar run,
        // so re-executing the same bar produces a new tick and resets the counter to 0.
        const execTick = this.context._execTick || 0;
        if (execTick !== this._acLastExecTick) {
            this._acCounter = 0;
            this._acLastExecTick = execTick;
        }
        const callsiteId = `alertcondition_${this._acCounter++}`;

        if (!cond) return;
        // A strategy compiles with alertcondition() calls, but no alert can be created from them
        // (Pine User Manual, Alerts).
        if (this.context.strategy) return;
        if (!alertsFireOnBar(this.context)) return;

        // Per-callsite, per-bar dedup — alertcondition fires once per bar per callsite
        // (prevents duplicate emissions when stream() re-executes the live bar)
        const gateKey = `${callsiteId}:${barIdx}`;
        if (this._acFiredKeys.has(gateKey)) return;
        this._acFiredKeys.add(gateKey);

        // Without a title argument, the condition is named "Alert" (Pine User Manual, Alerts).
        const t = title !== undefined && title !== null ? String(Series.from(title).get(0) ?? '') : 'Alert';
        const m = message !== undefined && message !== null ? String(Series.from(message).get(0) ?? '') : '';

        pushAlert(
            this.context,
            {
                type: 'alertcondition',
                id: callsiteId,
                title: t,
                message: m,
                bar_index: barIdx,
                time: this.context.data.openTime?.data?.[barIdx] ?? 0,
            },
            m,
        );
    }
    error(...args: any[]) {
        console.error('error called but is currently not implemented', args);
    }
    max_bars_back(series?: any, length?: any) {
        // No-op in PineTS — Pine Script uses this to hint the runtime about
        // how many historical bars a series needs. PineTS keeps full history.
    }

    /**
     * Converts date/time components to a UNIX timestamp in milliseconds.
     * Supports multiple signatures:
     *   timestamp(dateString)                                     — RFC 2822 / ISO 8601 string
     *   timestamp(year, month, day, hour?, minute?, second?)      — components, exchange timezone
     *   timestamp(timezone, year, month, day, hour?, minute?, second?) — components, explicit timezone
     */
    timestamp(...args: any[]) {
        const len = args.length;
        // Fast path for positional component forms (the hot path in calendar/session scripts):
        //   timestamp(timezone, year, month, day, hour?, minute?, second?)   // len >= 4
        //   timestamp(year, month, day, hour?, minute?, second?)             // len >= 3
        // Avoids allocating `args.map(...)` + running `parseArgsForPineParams` per call.
        if (len >= 3 && len <= 7) {
            const a0 = args[0] instanceof Series ? args[0].get(0) : args[0];
            if (typeof a0 === 'string' && len >= 4) {
                const y = args[1] instanceof Series ? args[1].get(0) : args[1];
                const m = args[2] instanceof Series ? args[2].get(0) : args[2];
                const d = args[3] instanceof Series ? args[3].get(0) : args[3];
                const h = len > 4 ? (args[4] instanceof Series ? args[4].get(0) : args[4]) : 0;
                const min = len > 5 ? (args[5] instanceof Series ? args[5].get(0) : args[5]) : 0;
                const s = len > 6 ? (args[6] instanceof Series ? args[6].get(0) : args[6]) : 0;
                if (
                    Number.isFinite(y) && y >= 100 &&
                    Number.isFinite(m) &&
                    Number.isFinite(d) &&
                    (h === undefined || Number.isFinite(h)) &&
                    (min === undefined || Number.isFinite(min)) &&
                    (s === undefined || Number.isFinite(s))
                ) {
                    const timezone = a0 || this.context.pine?.syminfo?.timezone || 'UTC';
                    return this._timestampFromComponents(timezone, y, m, d, h || 0, min || 0, s || 0);
                }
            } else if (typeof a0 === 'number' && len <= 6) {
                const m = args[1] instanceof Series ? args[1].get(0) : args[1];
                const d = args[2] instanceof Series ? args[2].get(0) : args[2];
                const h = len > 3 ? (args[3] instanceof Series ? args[3].get(0) : args[3]) : 0;
                const min = len > 4 ? (args[4] instanceof Series ? args[4].get(0) : args[4]) : 0;
                const s = len > 5 ? (args[5] instanceof Series ? args[5].get(0) : args[5]) : 0;
                if (
                    Number.isFinite(a0) && a0 >= 100 &&
                    Number.isFinite(m) &&
                    Number.isFinite(d) &&
                    (h === undefined || Number.isFinite(h)) &&
                    (min === undefined || Number.isFinite(min)) &&
                    (s === undefined || Number.isFinite(s))
                ) {
                    const timezone = this.context.pine?.syminfo?.timezone || 'UTC';
                    return this._timestampFromComponents(timezone, a0, m, d, h || 0, min || 0, s || 0);
                }
            }
        }

        // Unwrap Series values before passing to the signature parser
        const unwrapped = args.map((a) => (a instanceof Series ? a.get(0) : a));
        const parsed = parseArgsForPineParams<any>(unwrapped, TIMESTAMP_SIGNATURES, TIMESTAMP_ARGS_TYPES);

        // Overloads 2-5: component-based (check year first — timezone overload also matches dateString)
        if (parsed.year !== undefined) {
            const year = parsed.year;
            const month = parsed.month;
            const day = parsed.day;
            const hour = parsed.hour || 0;
            const minute = parsed.minute || 0;
            const second = parsed.second || 0;
            const timezone = parsed.timezone || this.context.pine?.syminfo?.timezone || 'UTC';
            return this._timestampFromComponents(timezone, year, month, day, hour, minute, second);
        }

        // Overload 1: timestamp(dateString)
        // Parse in exchange timezone (not system local time) to match TradingView behaviour.
        if (parsed.dateString !== undefined) {
            let ds = parsed.dateString.trim();
            // If the string already carries explicit timezone info, honour it
            if (/[Zz]$/.test(ds) || /[+-]\d{2}:?\d{2}$/.test(ds)) {
                return new Date(ds).getTime();
            }
            // A `GMT+5` / `UTC-3:30` suffix: the date before it is in that zone.
            const zoneSuffix = ds.match(/\s+((?:GMT|UTC)[+-]\d{1,2}(?::?\d{2})?)$/i);
            if (zoneSuffix) ds = ds.slice(0, zoneSuffix.index).trim();
            // Force UTC parse (normalize "YYYY-MM-DD HH:MM" → "YYYY-MM-DDTHH:MMZ")
            // then extract UTC components and reinterpret in exchange timezone.
            const isoStr = ds.includes('T') ? ds + 'Z' : ds.replace(/\s+/, 'T') + 'Z';
            let utcDate = new Date(isoStr);
            // Non-ISO formats ("04 Mar 2024 00:00"): read the components as UTC, not machine-local time.
            if (isNaN(utcDate.getTime())) utcDate = new Date(`${ds} UTC`);
            if (!isNaN(utcDate.getTime())) {
                const timezone = zoneSuffix ? zoneSuffix[1] : this.context.pine?.syminfo?.timezone || 'UTC';
                return this._timestampFromComponents(
                    timezone,
                    utcDate.getUTCFullYear(),
                    utcDate.getUTCMonth() + 1,
                    utcDate.getUTCDate(),
                    utcDate.getUTCHours(),
                    utcDate.getUTCMinutes(),
                    utcDate.getUTCSeconds(),
                );
            }
            // Fallback for other formats (RFC 2822, etc.)
            // RFC 2822 strings always include a timezone offset (e.g. "+0000"),
            // so they are normally caught by the explicit-TZ check above.
            // Any remaining string that reaches here is non-standard; parse as-is.
            return new Date(ds).getTime();
        }

        return NaN;
    }

    /**
     * Build a UNIX timestamp (ms) from calendar components interpreted in a given timezone.
     * Supports IANA timezone names ("America/New_York") and UTC offset strings ("UTC+5", "GMT-03:30").
     */
    private _timestampFromComponents(
        timezone: string,
        year: number,
        month: number,
        day: number,
        hour: number,
        minute: number,
        second: number,
    ): number {
        // 16-slot zero-allocation ring cache: session-boundary computations repeat the exact
        // same (tz, y, m, d, h, min, s) tuples on every bar of a day.
        for (let i = 0; i < TS_CACHE_SIZE; i++) {
            if (
                _tsCacheD[i] === day &&
                _tsCacheH[i] === hour &&
                _tsCacheMin[i] === minute &&
                _tsCacheM[i] === month &&
                _tsCacheY[i] === year &&
                _tsCacheS[i] === second &&
                _tsCacheTz[i] === timezone
            ) {
                return _tsCacheVal[i];
            }
        }

        // Pine Script months are 1-based, JS Date months are 0-based
        // Pine Script allows out-of-range values (they roll over), and so does JS Date
        let utcMs = Date.UTC(year, month - 1, day, hour, minute, second);
        // Fix 2-digit years: Date.UTC(20, ...) gives 1920, not 0020
        if (year >= 0 && year < 100) {
            const tmp = new Date(utcMs);
            tmp.setUTCFullYear(year);
            utcMs = tmp.getTime();
        }

        let result: number;
        const tzNorm = timezone.trim();
        if (tzNorm === 'UTC' || tzNorm === 'GMT' || tzNorm === 'Etc/UTC') {
            result = utcMs;
        } else {
            // Try parsing as UTC/GMT offset: "UTC+5", "UTC-03:30", "GMT+5:30"
            const c0 = tzNorm.charCodeAt(0);
            const offsetMatch =
                c0 === 85 || c0 === 117 || c0 === 71 || c0 === 103
                    ? tzNorm.match(/^(?:UTC|GMT)([+-])(\d{1,2})(?::?(\d{2}))?$/i)
                    : null;
            if (offsetMatch) {
                const sign = offsetMatch[1] === '+' ? 1 : -1;
                const offsetHours = parseInt(offsetMatch[2], 10);
                const offsetMinutes = parseInt(offsetMatch[3] || '0', 10);
                const totalOffsetMs = sign * (offsetHours * 60 + offsetMinutes) * 60 * 1000;
                // The user's components are in the given offset, so subtract to get UTC
                result = utcMs - totalOffsetMs;
            } else {
                // IANA timezone name — use Intl to compute the offset
                try {
                    result = this._timestampFromIANA(timezone, year, month, day, hour, minute, second, utcMs);
                } catch {
                    // Fallback to UTC if timezone is unrecognized
                    result = utcMs;
                }
            }
        }

        if (!Number.isNaN(result) && year >= 100) {
            const slot = _tsCacheNext;
            _tsCacheNext = (slot + 1) & (TS_CACHE_SIZE - 1);
            _tsCacheTz[slot] = timezone;
            _tsCacheY[slot] = year;
            _tsCacheM[slot] = month;
            _tsCacheD[slot] = day;
            _tsCacheH[slot] = hour;
            _tsCacheMin[slot] = minute;
            _tsCacheS[slot] = second;
            _tsCacheVal[slot] = result;
        }
        return result;
    }

    /**
     * Convert calendar components in an IANA timezone to a UTC timestamp.
     * Uses Intl.DateTimeFormat to determine the timezone offset.
     */
    private _timestampFromIANA(timezone: string, year: number, month: number, day: number, hour: number, minute: number, second: number, utcEstimateMs: number): number {
        // Build a rough UTC estimate, then use Intl to find the actual offset
        const utcEstimate = new Date(utcEstimateMs);

        // Format the estimate in the target timezone to extract its parts
        const formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            second: 'numeric',
            hour12: false,
        });

        const parts = formatter.formatToParts(utcEstimate);
        const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10);

        const tzYear = get('year');
        const tzMonth = get('month');
        const tzDay = get('day');
        let tzHour = get('hour');
        if (tzHour === 24) tzHour = 0; // Intl may return 24 for midnight
        const tzMinute = get('minute');
        const tzSecond = get('second');

        // Offset = what Intl says the time is minus what UTC says
        const tzDate = new Date(Date.UTC(tzYear, tzMonth - 1, tzDay, tzHour, tzMinute, tzSecond));
        if (tzYear >= 0 && tzYear < 100) tzDate.setUTCFullYear(tzYear);
        const offsetMs = tzDate.getTime() - utcEstimateMs;

        // The user's components are local to the timezone, so subtract the offset
        return utcEstimateMs - offsetMs;
    }

    //types
    bool(series: any) {
        const val = Series.from(series).get(0);
        if (typeof val === 'boolean') return val;
        // A v5 bool can be na, so bool(na) stays na there; v6 bools are never na.
        if ((val === null || val === undefined || (typeof val === 'number' && isNaN(val))) && this.context?.pineVersion < 6) return NaN;
        return val !== null && val !== undefined && !isNaN(val) && val !== 0;
    }
    int(series: any) {
        const val = Series.from(series).get(0);
        if (typeof val !== 'number')
            throw new Error(
                `Cannot call "int" with argument "x"="${val}". An argument of "literal string" type was used but a "simple int" is expected.`,
            );
        return Math.trunc(val);
    }
    float(series: any) {
        const val = Series.from(series).get(0);
        if (typeof val !== 'number')
            throw new Error(
                `Cannot call "float" with argument "x"="${val}". An argument of "literal string" type was used but a "const float" is expected.`,
            );
        return val;
    }
    string(series: any) {
        //Pine Script seems to be throwing an error for any argument that is not a string
        //the following implementation might need to be updated in the future
        const val = Series.from(series).get(0);
        // string(na) is the na string, which is the empty string.
        if (val === null || val === undefined || (typeof val === 'number' && isNaN(val))) return '';
        return val.toString();
    }

    Type(definition: Record<string, string | [string, any]>, typeName?: string) {
        // Extract field names, types, and defaults from definition.
        // Fields can be either 'type' (no default) or ['type', defaultValue].
        const definitionKeys = Object.keys(definition);
        const fieldTypes: Record<string, string> = {};
        const fieldDefaults: Record<string, any> = {};
        const pineVersion = this.context?.pineVersion;
        for (const key of definitionKeys) {
            let val: any = definition[key];
            // $.param() wraps ['type', default] arrays in Series — unwrap them
            // so we can detect the [type, default] structure.
            if (val instanceof Series) {
                val = val.data;
            }
            if (Array.isArray(val)) {
                fieldTypes[key] = val[0];
                fieldDefaults[key] = val[1];
            } else {
                fieldTypes[key] = val;
                // No default — field is na (undefined) when not provided
            }
        }

        const UDT: any = {
            // The Pine type name, when the transpiler passed it (only for types that carry a user
            // `method`): lets `Context.callMethod` recognise an instance of this type.
            __name__: typeName,
            new: function (...args: any[]) {
                // Map positional args to field names, applying defaults for missing args
                const mappedArgs: Record<string, any> = {};

                // Detect a trailing named-args object. The transpiler turns
                //   MyType.new(p1, p2, named1 = v1, named2 = v2)
                // into
                //   MyType.new(p1, p2, { named1: v1, named2: v2 })
                // The named-args object is always the LAST positional, so check
                // args[args.length - 1] — not args[0]. Pure-named calls (length 1)
                // and mixed positional+named calls are both handled by this rule.
                let namedArgs: Record<string, any> | null = null;
                if (args.length > 0) {
                    const last = args[args.length - 1];
                    if (
                        last &&
                        typeof last === 'object' &&
                        !(last instanceof Series) &&
                        !Array.isArray(last) &&
                        !(last instanceof PineTypeObject)
                    ) {
                        const keys = Object.keys(last);
                        if (keys.length > 0 && keys.some((k) => definitionKeys.includes(k))) {
                            namedArgs = last;
                            args = args.slice(0, -1);
                        }
                    }
                }

                for (let i = 0; i < definitionKeys.length; i++) {
                    const key = definitionKeys[i];
                    if (namedArgs && key in namedArgs) {
                        mappedArgs[key] = namedArgs[key];
                    } else if (i < args.length) {
                        mappedArgs[key] = args[i];
                    } else if (key in fieldDefaults) {
                        // Evaluate default at construction time — handles series references
                        // (e.g. hl2) that need to resolve to the current bar's value.
                        mappedArgs[key] = Series.from(fieldDefaults[key]).get(0);
                    }
                    // else: field remains absent (na/undefined)

                    // An na string field holds the na string, which is the empty string.
                    if (/(^|\s)string$/.test(fieldTypes[key] ?? '')) {
                        const v = mappedArgs[key];
                        if (v === undefined || v === null || (typeof v === 'number' && isNaN(v))) mappedArgs[key] = '';
                    }
                    // A v6 bool is never na: an unset bool field is false.
                    if (pineVersion >= 6 && /(^|\s)bool$/.test(fieldTypes[key] ?? '')) {
                        const v = mappedArgs[key];
                        if (v === undefined || v === null || (typeof v === 'number' && isNaN(v))) mappedArgs[key] = false;
                    }
                }
                return new PineTypeObject(mappedArgs, this.context, UDT);
            },

            copy: function (object: PineTypeObject) {
                return new PineTypeObject(object._fieldValues(), this.context, UDT);
            },

            // Factory metadata exposed for the request.security_lower_tf
            // pure-builtin fast path. `_fieldDefaults` holds the ORIGINAL
            // default-initializer expressions (e.g. the `open` Series for
            // `float o = open`) — Series identities preserved so the
            // detector can compare against `context.data.<builtin>`.
            // `_definitionKeys` is the field order matching positional
            // construction.
            _fieldDefaults: fieldDefaults,
            _definitionKeys: definitionKeys,
        };
        return UDT;
    }
}
