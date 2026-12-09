const NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i;

export function parseMathExpression(input) {
  const source = String(input ?? '').trim();
  if (!source) throw new Error('请输入数学表达式。');
  if (source.length > 120) throw new Error('表达式过长，请控制在 120 个字符以内。');

  const normalized = source
    .replace(/[×·]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[−–—]/g, '-');
  const tokens = [];
  let index = 0;

  while (index < normalized.length) {
    const rest = normalized.slice(index);
    const char = normalized[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '√') {
      tokens.push({ type: 'sqrt' });
      index += 1;
      continue;
    }
    if (/^sqrt\b/i.test(rest)) {
      tokens.push({ type: 'sqrt' });
      index += 4;
      continue;
    }
    const numberMatch = rest.match(NUMBER);
    if (numberMatch) {
      const value = Number(numberMatch[0]);
      if (!Number.isFinite(value)) throw new Error('数字超出有效范围。');
      tokens.push({ type: 'number', value });
      index += numberMatch[0].length;
      continue;
    }
    if ('+-*/()'.includes(char)) {
      tokens.push({ type: char });
      index += 1;
      continue;
    }
    throw new Error('不支持字符“' + char + '”。请使用数字、√/sqrt、括号和四则运算。');
  }

  if (!tokens.length) throw new Error('请输入数学表达式。');

  // Support common handwritten-style multiplication, e.g. 2√3, 2sqrt(5), 2(3+1).
  const expanded = [];
  for (const token of tokens) {
    const previous = expanded[expanded.length - 1];
    if (previous &&
        (previous.type === 'number' || previous.type === ')') &&
        (token.type === 'sqrt' || token.type === '(')) {
      expanded.push({ type: '*' });
    }
    expanded.push(token);
  }

  let cursor = 0;
  const peek = () => expanded[cursor]?.type;

  function parseExpression() {
    let value = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const operator = expanded[cursor++].type;
      const next = parseTerm();
      value = operator === '+' ? value + next : value - next;
    }
    return value;
  }

  function parseTerm() {
    let value = parseUnary();
    while (peek() === '*' || peek() === '/') {
      const operator = expanded[cursor++].type;
      const next = parseUnary();
      if (operator === '/' && next === 0) throw new Error('表达式中不能除以 0。');
      value = operator === '*' ? value * next : value / next;
    }
    return value;
  }

  function parseUnary() {
    if (peek() === '+') {
      cursor += 1;
      return parseUnary();
    }
    if (peek() === '-') {
      cursor += 1;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const token = expanded[cursor++];
    if (!token) throw new Error('表达式不完整，请检查末尾是否缺少数字或括号。');
    if (token.type === 'number') return token.value;
    if (token.type === '(') {
      const value = parseExpression();
      if (peek() !== ')') throw new Error('括号不匹配，请补全右括号。');
      cursor += 1;
      return value;
    }
    if (token.type === 'sqrt') {
      let radicand;
      if (peek() === '(') {
        cursor += 1;
        radicand = parseExpression();
        if (peek() !== ')') throw new Error('根号内的括号不匹配。');
        cursor += 1;
      } else {
        radicand = parseUnary();
      }
      if (radicand < 0) throw new Error('实数范围内不能对负数开平方。');
      return Math.sqrt(radicand);
    }
    throw new Error('表达式格式不正确，请检查运算符和括号。');
  }

  const result = parseExpression();
  if (cursor !== expanded.length) throw new Error('表达式格式不正确，请检查是否有多余内容。');
  if (!Number.isFinite(result)) throw new Error('计算结果超出有效范围。');
  return result;
}
