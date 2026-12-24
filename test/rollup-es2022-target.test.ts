import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

describe('rollup esbuild target', () => {
    it('builds without __publicField helpers', () => {
        execSync('npm run build', { stdio: 'pipe' });
        const esm = readFileSync('./dist/pinets.min.es.js', 'utf8');
        expect(esm).not.toContain('__publicField');
        expect(esm).not.toContain('Object.defineProperty');
    });
});
