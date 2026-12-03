import type { JsonValue } from '@rose/plugin-sdk';
import type { BinaryOp, Expr } from './source';

export class ExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionError';
  }
}

export function truthy(value: JsonValue | undefined): boolean {
  return Boolean(value);
}

function asNumber(value: JsonValue | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ExpressionError('Expression expects a finite number.');
  }
  return value;
}

function compare(op: BinaryOp, left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  if (op === '==') return left === right;
  if (op === '!=') return left !== right;
  if (typeof left === 'number' && typeof right === 'number') {
    if (op === '<') return left < right;
    if (op === '<=') return left <= right;
    if (op === '>') return left > right;
    if (op === '>=') return left >= right;
  }
  if (typeof left === 'string' && typeof right === 'string') {
    if (op === '<') return left < right;
    if (op === '<=') return left <= right;
    if (op === '>') return left > right;
    if (op === '>=') return left >= right;
  }
  return false;
}

export function evaluateExpr(expr: Expr, vars: Readonly<Record<string, JsonValue>>): JsonValue {
  switch (expr.kind) {
    case 'lit':
      return expr.value;
    case 'var':
      return vars[expr.name] ?? null;
    case 'unary': {
      const value = evaluateExpr(expr.expr, vars);
      if (expr.op === '!') return !truthy(value);
      return -asNumber(value);
    }
    case 'binary': {
      if (expr.op === '&&') {
        return truthy(evaluateExpr(expr.left, vars)) && truthy(evaluateExpr(expr.right, vars));
      }
      if (expr.op === '||') {
        return truthy(evaluateExpr(expr.left, vars)) || truthy(evaluateExpr(expr.right, vars));
      }
      const left = evaluateExpr(expr.left, vars);
      const right = evaluateExpr(expr.right, vars);
      if (
        expr.op === '==' ||
        expr.op === '!=' ||
        expr.op === '<' ||
        expr.op === '<=' ||
        expr.op === '>' ||
        expr.op === '>='
      ) {
        return compare(expr.op, left, right);
      }
      const a = asNumber(left);
      const b = asNumber(right);
      switch (expr.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return b === 0 ? 0 : a / b;
        case '%':
          return b === 0 ? 0 : a % b;
        default:
          throw new ExpressionError(`Unknown operator: ${String(expr.op)}`);
      }
    }
  }
}
