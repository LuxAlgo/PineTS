// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { findSecContextIdx } from '../../src/namespaces/request/utils/findSecContextIdx';

describe('higher-timeframe mapping across sessions (#406)', () => {
    // Two sessions expressed in hours from the start of the first day.
    const opens = [9.5, 33.5];
    const closes = [16, 40];

    it('publishes at the actual close and keeps the last confirmed bar through the gap', () => {
        const chartCloses = [11, 15.99, 16, 18, 24, 34, 39.99, 40, 50];
        expect(chartCloses.map(t => findSecContextIdx(t - 1, t, opens, closes))).toEqual([-1, -1, 0, 0, 0, 0, 0, 1, 1]);
    });

    it.each([
        { mode: 'lookahead_on', lookahead: true, realtime: false },
        { mode: 'realtime', lookahead: false, realtime: true },
    ])('uses the latest open in $mode', ({ lookahead, realtime }) => {
        const chartOpens = [9, 9.5, 16, 22, 33.49, 33.5, 42];
        expect(chartOpens.map(t => findSecContextIdx(t, t + 1, opens, closes, lookahead, realtime))).toEqual([-1, 0, 0, 0, 0, 1, 1]);
    });

    it('returns no index for empty history', () => {
        expect(findSecContextIdx(18, 19, [], [])).toBe(-1);
        expect(findSecContextIdx(18, 19, [], [], true)).toBe(-1);
    });
});
