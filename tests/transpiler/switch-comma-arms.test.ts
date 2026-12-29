// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 LuxAlgo

/**
 * Switch arms written with trailing commas.
 *
 * Real published scripts comma-separate their `switch` arms and finish with a bare `=>` default:
 *
 *     color = switch style
 *         'Dashed' => line.style_dashed,
 *         'Dotted' => line.style_dotted,
 *         => line.style_solid
 *
 * TradingView accepts that; the parser used to reject it with
 * `Unexpected token OPERATOR '=>'`, because the previous line ends with a comma and the lexer's
 * line-wrapping rule joins the next line onto it.
 */

import { describe, it, expect } from 'vitest';
import { pineToJS } from '../../src/transpiler/pineToJS/pineToJS.index';

const parse = (code: string) => pineToJS(code);

describe('Switch arms terminated by commas', () => {
    it('parses a bare `=>` default arm after comma-terminated arms', () => {
        const result = parse(`
//@version=5
indicator("Switch comma default")

f(style) =>
    switch style
        'Dashed' => 1,
        'Dotted' => 2,
        => 3

plot(f("Dashed"))
`);

        expect(result.errors ?? []).toEqual([]);
        expect(result.success).toBe(true);
    });

    it('parses comma-terminated arms without a default', () => {
        const result = parse(`
//@version=5
indicator("Switch comma no default")

f(style) =>
    switch style
        'Dashed' => 1,
        'Dotted' => 2

plot(f("Dashed"))
`);

        expect(result.errors ?? []).toEqual([]);
        expect(result.success).toBe(true);
    });

    it('still parses arms without commas (unchanged behaviour)', () => {
        const result = parse(`
//@version=5
indicator("Switch no commas")

f(style) =>
    switch style
        'Dashed' => 1
        'Dotted' => 2
        => 3

plot(f("Dashed"))
`);

        expect(result.errors ?? []).toEqual([]);
        expect(result.success).toBe(true);
    });

    it('parses a comma-terminated arm whose value is a call', () => {
        const result = parse(`
//@version=5
indicator("Switch comma call")

f(x) =>
    switch x
        'a' => ta.sma(close, 9),
        'b' => ta.ema(close, 9),
        => ta.rma(close, 9)

plot(f("a"))
`);

        expect(result.errors ?? []).toEqual([]);
        expect(result.success).toBe(true);
    });
});
