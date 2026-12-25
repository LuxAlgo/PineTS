// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 LuxAlgo

import PineTS from './PineTS.class';
import { Context } from './Context.class';
import { Provider } from './marketData/Provider.class';
import { Indicator } from './Indicator';
import { PineRuntimeError } from './errors/PineRuntimeError';
export type { PineRuntimeErrorCode } from './errors/PineRuntimeError';
export type { SourceMode } from './security/SourceMode';

// Provider classes for direct instantiation
export { BaseProvider } from './marketData/BaseProvider';
export { BinanceProvider } from './marketData/Binance/BinanceProvider.class';
export { FMPProvider } from './marketData/FMP/FMPProvider.class';
export { AlpacaProvider } from './marketData/Alpaca/AlpacaProvider.class';

// Provider types
export type { IProvider, IFootprintProvider, ISymbolInfo, BaseProviderConfig, ApiKeyProviderConfig, ProviderRequestOptions } from './marketData/IProvider';
export type { MarketTimeRequest, MarketTimeRange, MarketTradingDay, MarketTimePeriod, MarketTimeCoverage, MarketTimeSnapshot, MarketTimeSource } from './marketData/MarketTime';
export { hasFootprintData } from './marketData/IProvider';
export type { Kline, FootprintBar, FootprintLevel, PeriodType } from './marketData/types';
export { computeNextPeriodStart, localTimeToUTC, computeSessionClose, TIMEFRAME_SECONDS, TIMEFRAME_PERIOD_INFO } from './marketData/types';
export { aggregateCandles, selectSubTimeframe, getAggregationRatio } from './marketData/aggregation';

export { splitTickerModifier, stripTickerModifier, withTickerModifier, decodeTickerId, encodeTickerId } from './tickerModifier';

export { PineTS, Context, Provider, Indicator, PineRuntimeError };
export type { PineTSOptions } from './PineTS.class';
export type { IPineInput, IPineProp, PineInputType, PineInputDisplay, PinePropType, PreparedScript } from './Indicator';
export { INDICATOR_PROPS, STRATEGY_PROPS, propsForDeclaration } from './Indicator';

// Import resolver classes for direct instantiation (`import user/library/version as alias`)
export {
    ImportResolver,
    BaseImportResolver,
    MapImportResolver,
    FileImportResolver,
    UrlImportResolver,
    GitHubImportResolver,
    ChainImportResolver,
    FunctionImportResolver,
    resolveImports,
} from './imports';

// Import resolver types
export type {
    IImportResolver,
    ImportInfo,
    ImportResolverFn,
    BaseImportResolverConfig,
    MapImportResolverConfig,
    FileImportResolverConfig,
    UrlImportResolverConfig,
    GitHubImportResolverConfig,
    ChainImportResolverConfig,
} from './imports';
