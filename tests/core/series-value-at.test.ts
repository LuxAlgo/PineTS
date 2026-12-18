import { describe, expect, it } from 'vitest';
import { Series } from '../../src/Series';

describe('Series.valueAt', () => {
    it('reads the current value of a Series', () => {
        const s = new Series([1, 2, 3]);
        expect(Series.valueAt(s, 0)).toBe(3);
    });

    it('reads historical values of a Series', () => {
        const s = new Series([1, 2, 3]);
        expect(Series.valueAt(s, 1)).toBe(2);
        expect(Series.valueAt(s, 2)).toBe(1);
    });

    it('returns NaN for out-of-bounds Series offsets', () => {
        const s = new Series([1, 2, 3]);
        expect(Series.valueAt(s, 3)).toBeNaN();
    });

    it('reads raw arrays from the end', () => {
        const arr = [10, 20, 30];
        expect(Series.valueAt(arr, 0)).toBe(30);
        expect(Series.valueAt(arr, 1)).toBe(20);
        expect(Series.valueAt(arr, 2)).toBe(10);
    });

    it('returns NaN for out-of-bounds array indices', () => {
        const arr = [10, 20];
        expect(Series.valueAt(arr, 2)).toBeNaN();
        expect(Series.valueAt(arr, -1)).toBeNaN();
    });

    it('returns scalar values at index 0', () => {
        expect(Series.valueAt(42, 0)).toBe(42);
        expect(Series.valueAt('hello', 0)).toBe('hello');
        expect(Series.valueAt(true, 0)).toBe(true);
    });

    it('returns NaN for scalar values at non-zero indices', () => {
        expect(Series.valueAt(42, 1)).toBeNaN();
        expect(Series.valueAt('hello', 2)).toBeNaN();
    });

    it('treats null/undefined as index 0', () => {
        const s = new Series([1, 2, 3]);
        expect(Series.valueAt(s, null as any)).toBe(3);
        expect(Series.valueAt(s, undefined as any)).toBe(3);
    });

    it('treats NaN index as 0', () => {
        const s = new Series([1, 2, 3]);
        expect(Series.valueAt(s, NaN)).toBe(3);
    });

    it('truncates fractional indices', () => {
        const s = new Series([1, 2, 3]);
        expect(Series.valueAt(s, 1.7)).toBe(2);
        expect(Series.valueAt(s, 2.1)).toBe(1);
    });

    it('passes through null/undefined sources at index 0 and returns NaN at non-zero indices', () => {
        expect(Series.valueAt(null, 0)).toBeNull();
        expect(Series.valueAt(undefined, 0)).toBeUndefined();
        expect(Series.valueAt(null, 1)).toBeNaN();
        expect(Series.valueAt(undefined, 1)).toBeNaN();
    });

    it('unwraps dual-use helpers with a Series backing', () => {
        const s = new Series([5, 6, 7]);
        const helper = { __value: s };
        expect(Series.valueAt(helper, 0)).toBe(7);
        expect(Series.valueAt(helper, 1)).toBe(6);
    });

    it('returns NaN for dual-use helpers with scalar backing at non-zero index', () => {
        const helper = { __value: 123 };
        expect(Series.valueAt(helper, 0)).toBe(123);
        expect(Series.valueAt(helper, 1)).toBeNaN();
    });

    it('defaults index to 0', () => {
        const s = new Series([9, 8, 7]);
        expect(Series.valueAt(s)).toBe(7);
        expect(Series.valueAt([1, 2, 3])).toBe(3);
    });
});

describe('Series.valueOf', () => {
    it('returns the current value of a Series', () => {
        const s = new Series([1, 2, 3]);
        expect(Series.valueOf(s)).toBe(3);
    });

    it('returns the last element of an array', () => {
        expect(Series.valueOf([10, 20, 30])).toBe(30);
    });

    it('returns scalars unchanged', () => {
        expect(Series.valueOf(42)).toBe(42);
        expect(Series.valueOf('hello')).toBe('hello');
        expect(Series.valueOf(true)).toBe(true);
    });

    it('unwraps dual-use helpers', () => {
        const s = new Series([5, 6, 7]);
        expect(Series.valueOf({ __value: s })).toBe(7);
        expect(Series.valueOf({ __value: 123 })).toBe(123);
    });

    it('returns null/undefined as-is', () => {
        expect(Series.valueOf(null)).toBeNull();
        expect(Series.valueOf(undefined)).toBeUndefined();
    });
});
