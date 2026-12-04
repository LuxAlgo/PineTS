// SPDX-License-Identifier: AGPL-3.0-only

import type { Context } from '../../../Context.class';
import { plainTickerId, splitTickerModifier, tickerSession } from '../../../tickerModifier';

export function resolveDataset(context: Context, rawSymbol: unknown): { tickerId: string; session?: string; sameDataset: boolean } {
    const chart = splitTickerModifier(context.tickerId);
    const normalizedRaw =
        rawSymbol == null || (typeof rawSymbol === 'number' && Number.isNaN(rawSymbol))
            ? ''
            : typeof rawSymbol === 'string'
              ? rawSymbol
              : String(rawSymbol);
    const requested = normalizedRaw === '' ? context.tickerId : normalizedRaw;
    const request = splitTickerModifier(requested);
    const chartSymbol = chart.symbol ?? '';
    const rawRequestedSymbol = request.symbol ?? '';
    const requestedSymbol = rawRequestedSymbol === '' ? chartSymbol : rawRequestedSymbol;
    const chartInfo = splitTickerModifier(context.pine?.syminfo?.tickerid).symbol;
    const sameSymbol = requestedSymbol === chartSymbol ||
        // An unqualified chart ticker can have a canonical qualified id from
        // the provider. Never compare two qualified ids by their suffix.
        (!chartSymbol.includes(':') && requestedSymbol === chartInfo) ||
        (!requestedSymbol.includes(':') && chartSymbol.slice(chartSymbol.indexOf(':') + 1) === requestedSymbol);
    const chartSession = context._session ?? tickerSession(context.tickerId);
    const session = tickerSession(requested) ?? (sameSymbol ? chartSession : undefined);
    const chartType = chart.modifier === 'standard' ? null : chart.modifier;
    const requestedType = request.modifier === 'standard' ? null : request.modifier;
    const tickerId = rawRequestedSymbol === '' || (sameSymbol && !requestedSymbol.includes(':') && chartSymbol !== requestedSymbol)
        ? `${chartSymbol}${request.modifier ? `;${request.modifier}` : ''}`
        : plainTickerId(requested);
    return { tickerId, session, sameDataset: sameSymbol && chartType === requestedType && session === chartSession };
}
