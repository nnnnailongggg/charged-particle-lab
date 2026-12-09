import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMathExpression } from '../src/math-expression.js';

const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, actual + ' should be close to ' + expected);

test('parses square-root notation and implicit multiplication', () => {
  closeTo(parseMathExpression('√2'), Math.sqrt(2));
  closeTo(parseMathExpression('2√3'), 2 * Math.sqrt(3));
  closeTo(parseMathExpression('√(2+2)'), 2);
  closeTo(parseMathExpression('2(3+1)'), 8);
  closeTo(parseMathExpression('2sqrt(5)'), 2 * Math.sqrt(5));
});

test('parses sqrt(), fractions, decimals and ordinary arithmetic', () => {
  closeTo(parseMathExpression('sqrt(2)'), Math.sqrt(2));
  closeTo(parseMathExpression('sqrt(3)/2'), Math.sqrt(3) / 2);
  closeTo(parseMathExpression('2*sqrt(5)'), 2 * Math.sqrt(5));
  closeTo(parseMathExpression('3/2'), 1.5);
  closeTo(parseMathExpression('(1+2)/3'), 1);
  closeTo(parseMathExpression('1+2*3'), 7);
  closeTo(parseMathExpression('3÷2'), 1.5);
  closeTo(parseMathExpression('2×sqrt(5)'), 2 * Math.sqrt(5));
  closeTo(parseMathExpression('1e-3'), 0.001);
});

test('rejects invalid, incomplete and non-real expressions', () => {
  for (const expression of ['', '2+', 'sqrt(', '(2+3', '2/0', 'sqrt(-1)', 'window.alert(1)', '2^^3']) {
    assert.throws(() => parseMathExpression(expression), undefined, expression);
  }
});
