// SPDX-License-Identifier: AGPL-3.0-only

import { Series } from '../Series';
import { parseArgsForPineParams } from './utils';
import { parseSessionSpec, isInSessionSpec } from './sessionSpec';
import { PineRuntimeError } from '../errors/PineRuntimeError';
import { canonicalTimeframe, parseTimeframe, ParsedTimeframe, timeframeBarEnd } from '../timeframe';
import { tradingPeriodStart } from './tradingPeriod';
import { getContextMarketTime } from '../marketData/MarketTime';

// Upper bound on the bars a negative bars_back or a timeframe_bars_back offset walks.
const MAX_PERIOD_STEPS = 5000;

// Current values of the arguments; named arguments arrive as a trailing plain object
// whose values may be series too (`time(tf, session = sessionInput)`).
function unwrapTimeArgs(args: any[]): any[] {
    const unwrap = (a: any) => (a instanceof Series ? a.get(0) : a);
    const isNamedArgs = (a: any) => a !== null && typeof a === 'object' && Object.getPrototypeOf(a) === Object.prototype;
    return args.map((a) => (isNamedArgs(a) ? Object.fromEntries(Object.entries(a).map(([k, v]) => [k, unwrap(v)])) : unwrap(a)));
}

// ── Shared timezone utility ──────────────────────────────────────────

interface DateParts {
    year: number;
    month: number; // 1-12
    day: number; // 1-31
    hour: number; // 0-23
    minute: number; // 0-59
    second: number; // 0-59
    dayOfWeek: number; // JS convention: 0=Sun, 1=Mon, ..., 6=Sat
}

/**
 * Decompose a UTC-millisecond timestamp into calendar parts
 * interpreted in the given timezone.
 */
export function getDatePartsInTimezone(timestamp: number, timezone: string): DateParts {
    const tzNorm = timezone.trim();

    // Fast path: plain UTC / GMT / Etc/UTC
    if (tzNorm === 'UTC' || tzNorm === 'GMT' || tzNorm === 'Etc/UTC') {
        const d = new Date(timestamp);
        return {
            year: d.getUTCFullYear(),
            month: d.getUTCMonth() + 1,
            day: d.getUTCDate(),
            hour: d.getUTCHours(),
            minute: d.getUTCMinutes(),
            second: d.getUTCSeconds(),
            dayOfWeek: d.getUTCDay(),
        };
    }

    // UTC/GMT offset notation: "UTC+5", "GMT-03:30", etc.
    const offsetMatch = tzNorm.match(/^(?:UTC|GMT)([+-])(\d{1,2})(?::?(\d{2}))?$/i);
    if (offsetMatch) {
        const sign = offsetMatch[1] === '+' ? 1 : -1;
        const offsetHours = parseInt(offsetMatch[2], 10);
        const offsetMinutes = parseInt(offsetMatch[3] || '0', 10);
        const totalOffsetMs = sign * (offsetHours * 60 + offsetMinutes) * 60 * 1000;
        const d = new Date(timestamp + totalOffsetMs);
        return {
            year: d.getUTCFullYear(),
            month: d.getUTCMonth() + 1,
            day: d.getUTCDate(),
            hour: d.getUTCHours(),
            minute: d.getUTCMinutes(),
            second: d.getUTCSeconds(),
            dayOfWeek: d.getUTCDay(),
        };
    }

    // IANA timezone name — use Intl.DateTimeFormat
    try {
        const formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            second: 'numeric',
            weekday: 'short',
            hour12: false,
        });
        const parts = formatter.formatToParts(new Date(timestamp));
        const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10);

        let hour = get('hour');
        if (hour === 24) hour = 0;

        const weekdayStr = parts.find((p) => p.type === 'weekday')?.value || 'Sun';
        const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

        return {
            year: get('year'),
            month: get('month'),
            day: get('day'),
            hour,
            minute: get('minute'),
            second: get('second'),
            dayOfWeek: dayMap[weekdayStr] ?? 0,
        };
    } catch {
        // Fallback to UTC on error
        const d = new Date(timestamp);
        return {
            year: d.getUTCFullYear(),
            month: d.getUTCMonth() + 1,
            day: d.getUTCDate(),
            hour: d.getUTCHours(),
            minute: d.getUTCMinutes(),
            second: d.getUTCSeconds(),
            dayOfWeek: d.getUTCDay(),
        };
    }
}

// ── ISO week number helper ───────────────────────────────────────────

/**
 * ISO 8601 week number (1-53). Monday-start, week containing Jan 4th is week 1.
 */
export function getISOWeekNumber(year: number, month: number, day: number): number {
    const date = new Date(Date.UTC(year, month - 1, day));
    // Set to nearest Thursday: current date + 4 - current day number (Mon=1, Sun=7)
    const dayNum = date.getUTCDay() || 7; // Convert Sun=0 to Sun=7
    date.setUTCDate(date.getUTCDate() + 4 - dayNum);
    // Get first day of year
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    // Calculate full weeks to nearest Thursday
    return Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

// ── TimeHelper (moved from Core.ts) ─────────────────────────────────

//prettier-ignore
const TIME_SIGNATURES = [
    // time(timeframe)
    ['timeframe'],
    // time(timeframe, bars_back)
    ['timeframe', 'bars_back'],
    // time(timeframe, session, bars_back)
    ['timeframe', 'session', 'bars_back'],
    // time(timeframe, session, bars_back, timeframe_bars_back)
    ['timeframe', 'session', 'bars_back', 'timeframe_bars_back'],
    // time(timeframe, session, timezone, bars_back, timeframe_bars_back)
    ['timeframe', 'session', 'timezone', 'bars_back', 'timeframe_bars_back'],
];

//prettier-ignore
const TIME_ARGS_TYPES = {
    timeframe: 'string',
    session: 'string',
    timezone: 'string',
    bars_back: 'number',
    timeframe_bars_back: 'number',
};

/**
 * TimeHelper implements the dual-use `time` / `time_close` identifiers.
 * - Bare `time` → `time.__value` → openTime Series
 * - `time[1]` → `$.get(time.__value, 1)` → previous bar's time
 * - `time(timeframe)` → `time.any(timeframe)` → time function
 */
export class TimeHelper {
    private context: any;
    private dataField: string;

    constructor(context: any, dataField: string = 'openTime') {
        this.context = context;
        this.dataField = dataField;
    }

    get __value() {
        return this.context.data[this.dataField];
    }

    param(source: any, index: number = 0) {
        return Series.from(source).get(index);
    }

    any(...args: any[]) {
        const unwrapped = unwrapTimeArgs(args);
        const parsed = parseArgsForPineParams<any>(unwrapped, TIME_SIGNATURES, TIME_ARGS_TYPES);

        const rawBarsBack = parsed.bars_back ?? 0;
        const rawTfBarsBack = parsed.timeframe_bars_back ?? 0;
        if ((typeof rawBarsBack === 'number' && !Number.isFinite(rawBarsBack) && !Number.isNaN(rawBarsBack)) ||
            (typeof rawTfBarsBack === 'number' && !Number.isFinite(rawTfBarsBack) && !Number.isNaN(rawTfBarsBack))) {
            return NaN;
        }
        const barsBack = Number.isNaN(rawBarsBack) ? 0 : Math.trunc(rawBarsBack);
        const tfBarsBack = Number.isNaN(rawTfBarsBack) ? 0 : Math.trunc(rawTfBarsBack);
        const timeframe = parsed.timeframe || '';
        const isClose = this.dataField === 'closeTime';
        const sameTf = !timeframe || canonicalTimeframe(timeframe) === canonicalTimeframe(this.context.timeframe);
        const syminfo = this.context.pine?.syminfo;
        const exchangeTz = syminfo?.timezone || 'UTC';
        const session = syminfo?.session;

        const inSession = (barOpen: number, value: number) => {
            if (parsed.session === undefined || parsed.session === '') return value;
            const timezone = parsed.timezone || exchangeTz;
            return this._isInSession(barOpen, parsed.session, timezone) ? value : NaN;
        };

        // The chart bar's own time: read from the data.
        if (sameTf && barsBack >= 0 && tfBarsBack === 0) {
            const own = Series.from(this.context.data[this.dataField]).get(barsBack);
            if (own == null || isNaN(own)) return NaN;
            return inSession(isClose ? Series.from(this.context.data.openTime).get(barsBack) : own, own);
        }

        const chartTf = parseTimeframe(this.context.timeframe);
        const tf = sameTf ? chartTf : parseTimeframe(timeframe);
        if (!tf) throw new PineRuntimeError(`Cannot parse resolution '${timeframe}'. - Invalid format`, 'time');

        // Open of the chart bar `bars_back` bars ago; a negative offset projects the expected future bar.
        const openTime = Series.from(this.context.data.openTime);
        let barOpen = barsBack >= 0 ? openTime.get(barsBack) : openTime.get(0);
        const marketTime = getContextMarketTime(this.context);
        if (!sameTf && !parsed.session && (!parsed.timezone || parsed.timezone === exchangeTz) && marketTime) {
            // Resolve the chart-bar offset before the target-period offset. Only
            // actual chart keys can be looked up in a host dataset.
            const key = barsBack < 0 ? this.context.marketData?.[this.context.idx - barsBack]?.openTime : barOpen;
            const period = marketTime.period(chartTf, tf, key, tfBarsBack);
            if (period !== undefined) return (isClose ? period?.closeTime : period?.openTime) ?? NaN;
        }
        if (barOpen == null || isNaN(barOpen)) return NaN;
        if (barsBack < 0) {
            if (!chartTf || -barsBack > MAX_PERIOD_STEPS) return NaN;
            for (let k = 0; k < -barsBack; k++) barOpen = this._periodEnd(barOpen, chartTf);
        }

        // Open of the `timeframe` bar holding it, moved by `timeframe_bars_back` bars of that timeframe.
        let start = sameTf ? barOpen : tradingPeriodStart(barOpen, tf, exchangeTz, session);
        if (Math.abs(tfBarsBack) > MAX_PERIOD_STEPS) return NaN;
        for (let k = 0; k < tfBarsBack; k++) start = tradingPeriodStart(start - 1, tf, exchangeTz, session);
        for (let k = 0; k < -tfBarsBack; k++) start = tradingPeriodStart(this._periodEnd(start, tf), tf, exchangeTz, session);

        return inSession(barOpen, isClose ? this._periodEnd(start, tf) : start);
    }

    /** Close of the `tf` bar opening at `start`: the next bar's open on a 24/7 calendar. */
    private _periodEnd(start: number, tf: ParsedTimeframe): number {
        return timeframeBarEnd(start, tf);
    }

    /**
     * Session check: parses a full Pine session string — comma-separated
     * "HHMM-HHMM" windows with an optional ":days" suffix (1=Sunday..7=Saturday)
     * — and tests whether the timestamp falls within the session.
     * Malformed session strings halt the script, mirroring TradingView.
     */
    private _isInSession(timestamp: number, session: string, timezone: string): boolean {
        const spec = parseSessionSpec(session);
        if (!spec) {
            throw new PineRuntimeError(`Invalid session specification: "${session}"`, 'time');
        }

        const parts = getDatePartsInTimezone(timestamp, timezone);
        const minutesOfDay = parts.hour * 60 + parts.minute;
        return isInSessionSpec(spec, minutesOfDay, parts.dayOfWeek);
    }
}

// ── TimeComponentHelper ──────────────────────────────────────────────

//prettier-ignore
const TIME_COMPONENT_SIGNATURES = [
    // dayofmonth(), hour(), etc. — no args
    [],
    // dayofmonth(time)
    ['time'],
    // dayofmonth(time, timezone)
    ['time', 'timezone'],
];

//prettier-ignore
const TIME_COMPONENT_ARGS_TYPES = {
    time: 'number',
    timezone: 'string',
};

/**
 * Single parameterized class for all 8 dual-use time component identifiers:
 * dayofmonth, dayofweek, hour, minute, month, second, weekofyear, year.
 *
 * - Bare `dayofmonth` → `$.get(dayofmonth.__value, 0)` → current bar's value
 * - `dayofmonth[1]` → `$.get(dayofmonth.__value, 1)` → previous bar's value
 * - `dayofmonth(time)` → extract from given timestamp
 * - `dayofmonth(time, timezone)` → extract from timestamp in given timezone
 *
 * `__value` MUST be a Series (same shape as TimeHelper.__value): these
 * identifiers are series in Pine, so history indexing has to reach previous
 * bars. A scalar here would make `$.get(hour.__value, 1)` ignore the offset
 * and `param(...)` fall into its one-element scalar buffer — `hour[1]` would
 * be na on every bar and `hour != hour[1]` would never fire.
 */
export class TimeComponentHelper {
    private context: any;
    private extractor: (parts: DateParts) => number;

    /** Extracted component per bar, kept in lockstep with data.openTime. */
    private _cache: number[] = [];
    private _cacheTimezone: string | null = null;

    constructor(context: any, extractor: (parts: DateParts) => number) {
        this.context = context;
        this.extractor = extractor;
    }

    get __value(): Series {
        const openTime = this.context.data.openTime;
        const times: any[] = openTime instanceof Series ? openTime.data : Array.isArray(openTime) ? openTime : [];
        const timezone = this.context.pine?.syminfo?.timezone || 'UTC';

        if (timezone !== this._cacheTimezone) {
            this._cache = [];
            this._cacheTimezone = timezone;
        }
        const cache = this._cache;
        // Streaming updates pop bars off openTime before re-pushing them;
        // truncate so re-processed bars are re-extracted.
        if (cache.length > times.length) cache.length = times.length;
        for (let i = cache.length; i < times.length; i++) {
            const t = times[i];
            cache.push(t == null || isNaN(t) ? NaN : this.extractor(getDatePartsInTimezone(t, timezone)));
        }

        return new Series(cache, openTime instanceof Series ? openTime.offset : 0);
    }

    param(source: any, index: number = 0) {
        return Series.from(source).get(index);
    }

    any(...args: any[]) {
        const unwrapped = unwrapTimeArgs(args);

        // No args → same as bare identifier (current bar's value)
        if (unwrapped.length === 0) {
            return this.__value.get(0);
        }

        const parsed = parseArgsForPineParams<any>(unwrapped, TIME_COMPONENT_SIGNATURES, TIME_COMPONENT_ARGS_TYPES);

        const timestamp = parsed.time;
        if (timestamp === undefined || isNaN(timestamp)) return NaN;

        const timezone = parsed.timezone || this.context.pine?.syminfo?.timezone || 'UTC';
        const parts = getDatePartsInTimezone(timestamp, timezone);
        return this.extractor(parts);
    }
}

// ── Extractor functions ──────────────────────────────────────────────

export const EXTRACTORS = {
    dayofmonth: (parts: DateParts) => parts.day,
    dayofweek: (parts: DateParts) => (parts.dayOfWeek === 0 ? 1 : parts.dayOfWeek + 1), // Pine: Sun=1..Sat=7
    hour: (parts: DateParts) => parts.hour,
    minute: (parts: DateParts) => parts.minute,
    month: (parts: DateParts) => parts.month,
    second: (parts: DateParts) => parts.second,
    weekofyear: (parts: DateParts) => getISOWeekNumber(parts.year, parts.month, parts.day),
    year: (parts: DateParts) => parts.year,
};
