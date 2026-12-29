// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 LuxAlgo

/**
 * Imports packed onto a single line.
 *
 * Published scripts sometimes write:
 *
 *     import PineCoders/Time/3 as pct, import kaigouthro/hsvColor/15 as kai
 *
 * TradingView accepts it; the grammar expects one import per line, so the parser reported
 * `Unexpected token ',' in import statement`. The source is normalised into one import per line
 * before tokenising.
 */

import { describe, it, expect } from 'vitest';
import { pineToJS } from '../../src/transpiler/pineToJS/pineToJS.index';

const HEADER = '//@version=5\nindicator("Import list")\n';

describe('Comma-joined import statements', () => {
    it('parses several imports on one line', () => {
        const result = pineToJS(
            `${HEADER}import PineCoders/Time/3 as pct, import kaigouthro/hsvColor/15 as kai\nplot(close)\n`,
        );
        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
    });

    it('keeps three imports on one line separate', () => {
        const result = pineToJS(
            `${HEADER}import A/lib/1 as a, import B/lib/2 as b, import C/lib/3 as c\nplot(close)\n`,
        );
        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
    });

    it('still parses the conventional one-import-per-line form', () => {
        const result = pineToJS(`${HEADER}import A/lib/1 as a\nimport B/lib/2 as b\nplot(close)\n`);
        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
    });

    it('does not touch commas inside an import expression elsewhere', () => {
        const result = pineToJS(`${HEADER}x = math.max(1, 2)\nplot(x)\n`);
        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
    });
});
