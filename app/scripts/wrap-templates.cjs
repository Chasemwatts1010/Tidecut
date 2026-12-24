// One-off helper, after wrap-t.cjs: turn English template strings into t('... {{x}} ...', { x }).
const fs = require('fs');
const ts = require('typescript');

const WORDY = /[A-Za-z]{3,}[^`]*\s|\s[A-Za-z]{3,}/;
function q(s) { return "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"; }

for (const file of process.argv.slice(2)) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  function statics(n) {
    return [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' ');
  }
  function skip(n) {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isJsxAttribute(p) && ['key', 'style', 'testID', 'source', 'href'].includes(p.name.getText(sf))) return true;
      if (ts.isCallExpression(p)) {
        const c = p.expression.getText(sf);
        if (c === 't' && p.arguments[0] && n.pos >= p.arguments[0].pos && n.end <= p.arguments[0].end) return true;
        if (/^(console\.|router\.|fetch|getJson|encodeURIComponent|require)/.test(c)) return true;
      }
      if (ts.isImportDeclaration(p)) return true;
    }
    return !!n.head && /^\s*(https?:|\/|url\()/.test(n.head.text);
  }
  function nameFor(expr, used) {
    let base = 'v';
    if (ts.isIdentifier(expr)) base = expr.text;
    else if (ts.isPropertyAccessExpression(expr)) base = expr.name.text;
    else if (ts.isCallExpression(expr)) {
      const c = expr.expression;
      base = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : 'v';
    }
    base = base.replace(/\W/g, '') || 'v';
    let n = base, i = 2;
    while (used.has(n)) n = base + i++;
    used.add(n);
    return n;
  }
  // Rewrite an expression's text, converting English templates (and literals in ?: branches) inside it.
  function rewrite(node) {
    const edits = [];
    (function walk(x) {
      if (ts.isTemplateExpression(x) && WORDY.test(statics(x)) && !skip(x)) {
        edits.push([x.getStart(sf), x.end, convert(x)]);
        return;
      }
      if (ts.isNoSubstitutionTemplateLiteral(x) && /[A-Za-z]{3,}/.test(x.text) && !skip(x) && x.parent && ts.isConditionalExpression(x.parent)) {
        edits.push([x.getStart(sf), x.end, `t(${q(x.text)})`]);
        return;
      }
      if (ts.isStringLiteral(x) && /[A-Za-z]{3,}/.test(x.text) && x.parent && ts.isConditionalExpression(x.parent) && x !== x.parent.condition && !skip(x)) {
        edits.push([x.getStart(sf), x.end, `t(${q(x.text)})`]);
        return;
      }
      ts.forEachChild(x, walk);
    })(node);
    let text = node.getText(sf);
    const base = node.getStart(sf);
    edits.sort((a, b) => b[0] - a[0]);
    for (const [s, e, r] of edits) text = text.slice(0, s - base) + r + text.slice(e - base);
    return text;
  }
  function convert(tpl) {
    const used = new Set();
    let out = tpl.head.text;
    const values = [];
    for (const span of tpl.templateSpans) {
      const n = nameFor(span.expression, used);
      out += `{{${n}}}` + span.literal.text;
      values.push(`${n}: ${rewrite(span.expression)}`);
    }
    return `t(${q(out)}, { ${values.join(', ')} })`;
  }

  const edits = [];
  (function visit(x) {
    if (ts.isTemplateExpression(x) && WORDY.test(statics(x)) && !skip(x)) {
      edits.push([x.getStart(sf), x.end, convert(x)]);
      return;
    }
    ts.forEachChild(x, visit);
  })(sf);
  if (!edits.length) continue;
  edits.sort((a, b) => b[0] - a[0]);
  let out = src;
  for (const [s, e, r] of edits) out = out.slice(0, s) + r + out.slice(e);
  if (!/import \{[^}]*\bt\b[^}]*\} from '[^']*lib\/i18n'/.test(out)) console.log(`${file}: needs the t import`);
  fs.writeFileSync(file, out);
  console.log(`${file}: ${edits.length} templates`);
}
