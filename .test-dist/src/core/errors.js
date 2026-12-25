"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.errorCode = exports.AppError = void 0;
class AppError extends Error {
    code;
    constructor(code) {
        super(code);
        this.code = code;
        this.name = 'AppError';
    }
}
exports.AppError = AppError;
const errorCode = (error) => error instanceof AppError ? error.code : 'UNKNOWN';
exports.errorCode = errorCode;
