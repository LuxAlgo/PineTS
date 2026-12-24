import { describe, it, expect } from 'vitest';
import { parseArgsForPineParams } from '../../src/namespaces/utils';
import { Series } from '../../src/Series';

describe('parseArgsForPineParams fast paths', () => {
    const types = {
        series: 'series',
        number: 'number',
        string: 'string',
        boolean: 'boolean',
        color: 'color',
        size: 'size',
        any: 'any',
    };

    it('single-signature fast path: positional args', () => {
        const result = parseArgsForPineParams(
            [10, 'title', true],
            [['series', 'title', 'visible']],
            { series: 'series', title: 'string', visible: 'boolean' }
        );
        expect(result).toEqual({ series: 10, title: 'title', visible: true });
    });

    it('single-signature fast path: named args bag', () => {
        const result = parseArgsForPineParams(
            [{ title: 'named title', visible: false }],
            [['series', 'title', 'visible']],
            { series: 'series', title: 'string', visible: 'boolean' }
        );
        expect(result).toEqual({ title: 'named title', visible: false });
    });

    it('single-signature fast path: mixed positional and named args', () => {
        const result = parseArgsForPineParams(
            [10, { title: 'mixed title' }],
            [['series', 'title', 'visible']],
            { series: 'series', title: 'string', visible: 'boolean' }
        );
        expect(result).toEqual({ series: 10, title: 'mixed title' });
    });

    it('single-signature fast path: named args override positional', () => {
        const result = parseArgsForPineParams(
            [10, 'positional', true, { title: 'named wins' }],
            [['series', 'title', 'visible']],
            { series: 'series', title: 'string', visible: 'boolean' }
        );
        expect(result).toEqual({ series: 10, title: 'named wins', visible: true });
    });

    it('multi-signature bitmask path (<=30 sigs): picks surviving signature', () => {
        const result = parseArgsForPineParams(
            [10, 'label'],
            [
                ['x', 'y'],
                ['x', 'text'],
            ],
            { x: 'number', y: 'number', text: 'string' }
        );
        // First signature dies at position 1 because 'label' is not a number.
        // Second signature survives: x=10, text='label'.
        expect(result).toEqual({ x: 10, text: 'label' });
    });

    it('multi-signature bitmask path: merges matching param names from all surviving signatures', () => {
        const result = parseArgsForPineParams(
            [10, 'title'],
            [
                ['a', 'title'],
                ['b', 'title'],
            ],
            { a: 'number', b: 'number', title: 'string' }
        );
        // Both signatures survive because 10 matches a and b, and 'title' matches title.
        // title is written twice with the same value; result should contain a, b, title.
        expect(result).toEqual({ a: 10, b: 10, title: 'title' });
    });

    it('multi-signature bitmask path: NaN accepted for number and series', () => {
        const result = parseArgsForPineParams(
            [NaN, NaN],
            [
                ['x', 'y'],
                ['x', 'color'],
            ],
            { x: 'number', y: 'number', color: 'color' }
        );
        // NaN is accepted for number and series params. For color it is also accepted
        // by the type checker, but the NaN fast path only triggers for number/series.
        // Both signatures survive: x=NaN, y=NaN in sig0; x=NaN, color=NaN in sig1.
        expect(result.x).toBeNaN();
        expect(result.y).toBeNaN();
        expect(result.color).toBeNaN();
    });

    it('multi-signature array path (>30 sigs): falls back correctly', () => {
        const signatures: string[][] = [];
        for (let i = 0; i < 35; i++) {
            signatures.push(['x', `opt${i}`]);
        }
        const typesMap: Record<string, string> = { x: 'number' };
        for (let i = 0; i < 35; i++) {
            typesMap[`opt${i}`] = 'string';
        }
        const result = parseArgsForPineParams([10, 'value'], signatures, typesMap);
        // All signatures survive because 10 matches x and 'value' matches every opt slot.
        // The last signature writes opt34='value', earlier ones write opt0..opt33.
        expect(result.x).toBe(10);
        for (let i = 0; i < 35; i++) {
            expect(result[`opt${i}`]).toBe('value');
        }
    });

    it('multi-signature array path (>30 sigs): invalidates signatures by type', () => {
        const signatures: string[][] = [];
        for (let i = 0; i < 35; i++) {
            signatures.push(['x', `opt${i}`]);
        }
        const typesMap: Record<string, string> = { x: 'number' };
        for (let i = 0; i < 35; i++) {
            typesMap[`opt${i}`] = 'string';
        }
        const result = parseArgsForPineParams([10, 999], signatures, typesMap);
        // 999 is not a string, so every signature dies at position 1.
        // However x was already assigned at position 0 before invalidation.
        expect(result).toEqual({ x: 10 });
    });

    it('named args bag with Series values unwraps for scalar types', () => {
        const s = new Series([42]);
        const result = parseArgsForPineParams(
            [{ title: s, count: s }],
            [['title', 'count']],
            { title: 'string', count: 'number' }
        );
        expect(result.title).toBe(42);
        expect(result.count).toBe(42);
    });

    it('named args bag keeps Series for series type', () => {
        const s = new Series([42]);
        const result = parseArgsForPineParams(
            [{ src: s }],
            [['src']],
            { src: 'series' }
        );
        expect(result.src).toBe(s);
    });

    it('positional Series unwraps for scalar types', () => {
        const s = new Series([99]);
        const result = parseArgsForPineParams(
            [s, 'label'],
            [['value', 'title']],
            { value: 'number', title: 'string' }
        );
        expect(result.value).toBe(99);
        expect(result.title).toBe('label');
    });

    it('override takes precedence over positional and named args', () => {
        const result = parseArgsForPineParams(
            [10, { title: 'named' }],
            [['value', 'title']],
            { value: 'number', title: 'string' },
            { title: 'override wins', value: 999 }
        );
        expect(result).toEqual({ value: 999, title: 'override wins' });
    });

    it('undefined positional args are skipped', () => {
        const result = parseArgsForPineParams(
            [10, undefined, 'label'],
            [['value', 'ignored', 'title']],
            { value: 'number', ignored: 'string', title: 'string' }
        );
        expect(result).toEqual({ value: 10, title: 'label' });
    });

    it('single signature becomes invalid when arg count exceeds signature length', () => {
        const result = parseArgsForPineParams(
            [10, 'label', true, 'extra'],
            [['value', 'title']],
            { value: 'number', title: 'string' }
        );
        // Once valid0 becomes false, further positional args are ignored.
        // But options already assigned remain.
        expect(result).toEqual({ value: 10, title: 'label' });
    });

    it('multi-signature bitmask path: all signatures invalidated', () => {
        const result = parseArgsForPineParams(
            ['not-a-number'],
            [
                ['x', 'y'],
                ['x', 'z'],
            ],
            { x: 'number', y: 'number', z: 'number' }
        );
        expect(result).toEqual({});
    });

    it('empty args returns empty options', () => {
        const result = parseArgsForPineParams(
            [],
            [['value', 'title']],
            { value: 'number', title: 'string' }
        );
        expect(result).toEqual({});
    });

    it('single signature passed as flat array is normalized', () => {
        const result = parseArgsForPineParams(
            [5, 'x'],
            ['value', 'title'],
            { value: 'number', title: 'string' }
        );
        expect(result).toEqual({ value: 5, title: 'x' });
    });
});
