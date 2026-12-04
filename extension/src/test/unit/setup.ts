/**
 * Loaded by mocha (--require) before any test: makes `require('vscode')` resolve to the
 * in-memory fake so extension code can run under plain Node.
 */
import Module = require('module');
import { fakeVscode } from './fakeVscode';

type Loader = (request: string, parent: unknown, isMain: boolean) => unknown;
const moduleInternals = Module as unknown as { _load: Loader };
const originalLoad = moduleInternals._load;

moduleInternals._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === 'vscode') {
        return fakeVscode;
    }
    return originalLoad.call(this, request, parent, isMain);
};
