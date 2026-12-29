// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 LuxAlgo

/**
 * Line wrapping must never join a line that starts at column 0.
 *
 * A call can wrap onto a trailing comma:
 *
 *     box.new(left, top, right, bottom, text = txtBox,
 *          text_color = chart.fg_color)
 *
 * The next declaration sits at column 0. Because the wrapped line ends with a comma, the
 * continuation rule used to join that declaration onto the call, so `method appendSums (...) =>`
 * was swallowed and the parser reported `Unexpected token OPERATOR '=>'`.
 */

import { describe, it, expect } from 'vitest';
import { pineToJS } from '../../src/transpiler/pineToJS/pineToJS.index';

describe('Line wrapping at column zero', () => {
    it('does not join a top-level declaration onto a comma-ended wrapped call', () => {
        const result = pineToJS(`
//@version=6
indicator("wrap")

draw(left, top, right, bottom, txtBox) =>
    box.new(left, top, right, bottom, text = txtBox,
         text_color = chart.fg_color)

method appendSums(matrix<box> id) =>
    id

plot(close)
`);

        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
    });

    it('still joins an ordinary indented continuation', () => {
        const result = pineToJS(`
//@version=6
indicator("wrap2")

x = 1 +
    2
plot(x)
`);

        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
    });

    it('still joins a continuation indented by a non-multiple of four', () => {
        const result = pineToJS(`
//@version=6
indicator("wrap3")

x = math.max(1,
   2)
plot(x)
`);

        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
    });
});
