// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 LuxAlgo

// PineScript to JavaScript Converter
// Converts PineScript files to JavaScript using the parser and code generator

import { Lexer } from './lexer';
import { Parser } from './parser';
import { CodeGenerator } from './codegen';
import { analyzeInputs } from './inputs/analyzeInputs';
import { linkLibraries } from './linker';
import { extractPineScriptVersion } from './version';

export { extractPineScriptVersion };

/**
 * TradingView accepts comma-terminated `switch` arms:
 *
 *     color = switch style
 *         'Dashed' => line.style_dashed,
 *         'Dotted' => line.style_dotted,
 *         => line.style_solid
 *
 * The grammar here does not, and the trailing comma additionally makes the lexer join the next
 * arm onto that line, which swallows an arm and leaves the bare `=>` default dangling. Dropping
 * the separator is semantically neutral (it is a separator, not an expression operator) and makes
 * both spellings parse.
 */
export function normalizeSwitchArmCommas(source: string): string {
    return source.replace(/^([ \t]+[^\n]*?=>[^\n]*?)[ \t]*,[ \t]*$/gm, '$1');
}

/**
 * Published scripts sometimes pack their imports onto one line:
 *
 *     import PineCoders/Time/3 as pct, import kaigouthro/hsvColor/15 as kai
 *
 * TradingView accepts that; this grammar expects one import per line. Split them so each import
 * is its own statement - purely structural, no semantic change.
 */
export function normalizeImportLists(source: string): string {
    if (!/^\s*import\s/m.test(source)) return source;
    return source
        .split('\n')
        .map((line) => {
            if (!/^\s*import\s/.test(line)) return line;
            const parts = line.split(/,\s*(?=import\s)/);
            if (parts.length === 1) return line;
            const indent = line.match(/^\s*/)?.[0] ?? '';
            return parts.map((part, i) => (i === 0 ? part : indent + part.trim())).join('\n');
        })
        .join('\n');
}

/**
 * `options.libraries` maps import paths (`user/library/version`) to library
 * sources; the libraries the script imports are linked into its code. Imports
 * without a source are listed in `unresolvedImports` and left out of the code.
 */
export function pineToJS(sourceCode: string, options: any = {}) {
    // Step 0: Detect Pine Script version
    const version = extractPineScriptVersion(sourceCode);
    if (version === null) {
        return {
            success: false,
            version: null,
            error: 'Pine Script version not found. Please add //@version=X comment to your script.',
        };
    }
    // Check if version is supported (must be 5 or above)
    if (version < 5) {
        return {
            success: false,
            version: version,
            error: `Pine Script version ${version} is not supported. Only version 5 and above are supported.`,
        };
    }

    try {
        // Step 1: Tokenize
        const lexer = new Lexer(normalizeImportLists(normalizeSwitchArmCommas(sourceCode)));
        const tokens = lexer.tokenize();

        // Step 2: Parse to AST
        const parser = new Parser(tokens, { version });
        const ast = parser.parse();

        // Step 2a: Link imported libraries
        const { libraries, ...codegenRest } = options;
        const link = linkLibraries(ast, libraries);

        // Step 2b: Declare inputs (ids, labels, compile-time folded arguments)
        const inputs = analyzeInputs(ast, { version });

        // Step 3: Generate JavaScript (pass source code for comments)
        const codegenOptions = { ...codegenRest, sourceCode, version };
        const codegen = new CodeGenerator(codegenOptions);
        const jsCode = codegen.generate(ast);

        return {
            success: true,
            version: version,
            code: jsCode,
            ast: ast,
            tokens: tokens,
            inputs,
            imports: link.imports,
            unresolvedImports: link.unresolved,
        };
    } catch (error) {
        return {
            success: false,
            version,
            error: error.message,
            stack: error.stack,
        };
    }
}
