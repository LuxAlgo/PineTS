export class Series {
    /** Value of a read before the first bar: na, or `false` for a Pine v6 bool series (v6 bools are never na). */
    public beforeStart: any = NaN;
    /** Storage of a `varip` variable: re-executions of a bar do not roll its value back. */
    public varip?: boolean;

    constructor(public data: any[], public offset: number = 0) { }

    public get(index: number): any {
        // Pine reads an `na` offset as 0: `close[na]` is the current bar.
        if (index == null || Number.isNaN(index)) index = 0;
        // Pine history offsets are integers by definition; a fractional lookback
        // only arises from int-division divergence (e.g. `src[depth/2]`: Pine
        // computes int 5, JS `/` yields 5.5 — see RC2). Truncate the combined
        // lookback toward zero so the access resolves to a real bar instead of a
        // fractional array key (→ undefined). The general int/int→int fix belongs
        // in the transpiler; this is the boundary safety net.
        let lookback = this.offset + index;
        if (!Number.isInteger(lookback)) lookback = Math.trunc(lookback);
        const realIndex = this.data.length - 1 - lookback;
        if (realIndex < 0) return this.beforeStart;
        if (realIndex >= this.data.length) return NaN;
        return this.data[realIndex];
    }

    public set(index: number, value: any): void {
        const realIndex = this.data.length - 1 - (this.offset + index);
        if (realIndex >= 0 && realIndex < this.data.length) {
            this.data[realIndex] = value;
        }
    }

    public get length(): number {
        return this.data.length;
    }

    public toArray(): any[] {
        return this.data;
    }

    static from(source: any): Series {
        if (source instanceof Series) return source;
        if (Array.isArray(source)) return new Series(source);
        if (source != null && typeof source === 'object' && '__value' in source) {
            const inner = source.__value;
            // Dual-use helpers (time, time_close, ...) expose their backing Series.
            if (inner instanceof Series) return inner;
            // The `na` helper (NAHelper) exposes a scalar NaN. Resolve it so that
            // `nz(na)`, UDT field defaults like `float x = na`, and any other
            // consumer that goes through Series.from() see a real NaN instead of
            // the helper object itself.
            if (inner === null || typeof inner !== 'object') return new Series([inner]);
        }
        return new Series([source]); // Treat scalar as single-element array? Or handle differently?
        // Ideally, scalar should be treated as a series where get(0) returns the value, and get(>0) might be undefined or NaN?
        // But for now, let's wrap in array.
    }

    /**
     * Zero-allocation equivalent of `Series.from(source).get(index)`: reads a
     * Series, array, dual-use helper (`__value`), or scalar at `index` without
     * constructing a throwaway `[source]` array or `Series` wrapper.
     */
    static valueAt(source: any, index: number = 0): any {
        if (index === 0 || index == null || Number.isNaN(index)) return Series.valueOf(source);
        const idx = Number.isInteger(index) ? index : Math.trunc(index);
        if (idx === 0) return Series.valueOf(source);
        if (source instanceof Series) return source.get(idx);
        if (source == null || typeof source !== 'object') return NaN;
        if (Array.isArray(source)) {
            const real = source.length - 1 - idx;
            return real < 0 || real >= source.length ? NaN : source[real];
        }
        if ('__value' in source) {
            const inner = source.__value;
            if (inner instanceof Series) return inner.get(idx);
            if (inner === null || typeof inner !== 'object') return NaN;
        }
        return NaN;
    }

    /**
     * Zero-allocation equivalent of `Series.from(source).get(0)`: unwraps a
     * Series, array, dual-use helper (`__value`), or scalar to its current
     * value without constructing a throwaway `[source]` array or `Series`
     * wrapper.
     */
    static valueOf(source: any): any {
        if (source instanceof Series) return source.get(0);
        if (source == null || typeof source !== 'object') return source;
        if (Array.isArray(source)) return source[source.length - 1];
        if ('__value' in source) return Series.valueOf(source.__value);
        return source;
    }
}
