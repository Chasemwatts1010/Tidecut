// One-off helper: wrap user-visible English in t() so it can be translated.
//   node scripts/wrap-t.cjs file.tsx [...]
// Wraps JSX text, string attributes that people see (title, placeholder, labels...), the same
// keys inside option objects, and string arguments of Alert.alert. Adds the t import.
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const PROPS = new Set(['title', 'placeholder', 'accessibilityLabel', 'accessibilityHint', 'label', 'subtitle',
  'message', 'description', 'headerTitle', 'tabBarLabel', 'headerBackTitle', 'hint', 'body', 'cta', 'emptyText']);
const LETTERS = /[A-Za-z]/;

function q(s) {
  return "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}

function jsxPieces(raw) {
  // React Native/JSX whitespace: lines are trimmed and joined with single spaces; whitespace-only lines vanish.
  const lines = raw.split('\n');
  const lead = lines.length === 1 ? raw.match(/^\s*/)[0] : (lines[0].trim() ? lines[0].match(/^\s*/)[0] : '');
  const trail = lines.length === 1 ? raw.match(/\s*$/)[0] : (lines[lines.length - 1].trim() ? lines[lines.length - 1].match(/\s*$/)[0] : '');
  const text = lines.map((l) => l.trim()).filter(Boolean).join(' ');
  return { lead: lead ? ' ' : '', text, trail: trail ? ' ' : '' };
}

for (const file of process.argv.slice(2)) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits = [];
  const skipped = [];

  function tagName(el) {
    return el.openingElement.tagName.getText(sf);
  }
  function hasJsx(n) {
    let found = false;
    (function walk(x) {
      if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x) || ts.isJsxFragment(x)) found = true;
      else ts.forEachChild(x, walk);
    })(n);
    return found;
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
  // A literal inside a value (cond ? ' · best' : '') gets its own t().
  function wrapInner(expr) {
    const inner = [];
    (function walk(x) {
      if ((ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) && LETTERS.test(x.text)
          && !(x.parent && (ts.isCallExpression(x.parent) || ts.isElementAccessExpression(x.parent) || ts.isPropertyAssignment(x.parent) || ts.isBinaryExpression(x.parent) && /===|!==|==|!=/.test(x.parent.operatorToken.getText(sf))))) {
        inner.push([x.getStart(sf), x.end, `t(${q(x.text)})`]);
      }
      ts.forEachChild(x, walk);
    })(expr);
    let text = expr.getText(sf);
    const base = expr.getStart(sf);
    inner.sort((a, b) => b[0] - a[0]);
    for (const [s0, e0, r] of inner) text = text.slice(0, s0 - base) + r + text.slice(e0 - base);
    return text;
  }
  function sentence(el) {
    const kids = el.children;
    if (!['Text', 'SvgText'].includes(tagName(el))) return false;
    if (!kids.some((k) => ts.isJsxText(k) && LETTERS.test(k.getFullText(sf)))) return false;
    if (!kids.some((k) => ts.isJsxExpression(k) && k.expression)) return false;
    if (kids.some((k) => !ts.isJsxText(k) && !ts.isJsxExpression(k))) return false;
    if (kids.some((k) => ts.isJsxExpression(k) && k.expression && hasJsx(k.expression))) return false;
    if (kids.some((k) => ts.isJsxText(k) && /[&{}]/.test(k.getFullText(sf)))) return false;
    let tpl = '';
    const used = new Set();
    const values = [];
    kids.forEach((k, idx) => {
      if (ts.isJsxText(k)) {
        const raw = k.getFullText(sf);
        const { lead, text, trail } = jsxPieces(raw);
        if (text) tpl += lead + text + trail;
        else if (!raw.includes('\n')) tpl += raw; // spaces between two values on one line
      } else if (k.expression) {
        const e = k.expression;
        if ((ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e))) tpl += e.text;
        else {
          const n = nameFor(e, used);
          tpl += `{{${n}}}`;
          values.push(`${n}: ${wrapInner(e)}`);
        }
      }
    });
    tpl = tpl.replace(/\s+/g, ' ').trim();
    const first = kids[0], last = kids[kids.length - 1];
    edits.push([first.pos, last.end, `{t(${q(tpl)}, { ${values.join(', ')} })}`]);
    return true;
  }

  function visit(node) {
    if (ts.isJsxElement(node) && sentence(node)) {
      return; // handled whole; don't descend into its children
    }
    if (ts.isJsxExpression(node) && node.expression && node.parent && ts.isJsxElement(node.parent)
        && ['Text', 'SvgText'].includes(tagName(node.parent)) && !hasJsx(node.expression)) {
      const before = node.expression.getText(sf);
      const after = wrapInner(node.expression);
      if (after !== before) edits.push([node.expression.getStart(sf), node.expression.end, after]);
      return;
    }
    if (ts.isJsxText(node)) {
      const raw = node.getFullText(sf);
      if (LETTERS.test(raw)) {
        if (/[&{}]/.test(raw)) skipped.push(raw.trim());
        else {
          const { lead, text, trail } = jsxPieces(raw);
          edits.push([node.pos, node.end, `${lead}{t(${q(text)})}${trail}`]);
        }
      }
    } else if (ts.isJsxAttribute(node) && PROPS.has(node.name.getText(sf)) && node.initializer && ts.isStringLiteral(node.initializer)) {
      const v = node.initializer.text;
      if (LETTERS.test(v)) edits.push([node.initializer.getStart(sf), node.initializer.end, `{t(${q(v)})}`]);
    } else if (ts.isPropertyAssignment(node) && PROPS.has(node.name.getText(sf)) && ts.isStringLiteral(node.initializer)
      && insideJsx(node)) {
      const v = node.initializer.text;
      if (LETTERS.test(v)) edits.push([node.initializer.getStart(sf), node.initializer.end, `t(${q(v)})`]);
    } else if (ts.isCallExpression(node) && /(^|\.)Alert\.alert$/.test(node.expression.getText(sf))) {
      for (const a of node.arguments.slice(0, 2)) {
        if ((ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) && LETTERS.test(a.text)) {
          edits.push([a.getStart(sf), a.end, `t(${q(a.text)})`]);
        }
      }
      const buttons = node.arguments[2];
      if (buttons && ts.isArrayLiteralExpression(buttons)) {
        for (const b of buttons.elements) {
          if (!ts.isObjectLiteralExpression(b)) continue;
          for (const p of b.properties) {
            if (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'text' && ts.isStringLiteral(p.initializer)) {
              edits.push([p.initializer.getStart(sf), p.initializer.end, `t(${q(p.initializer.text)})`]);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  function insideJsx(n) {
    for (let p = n.parent; p; p = p.parent) if (ts.isJsxAttribute(p)) return true;
    return false;
  }
  visit(sf);
  if (!edits.length) { console.log(`${file}: nothing`); continue; }
  edits.sort((a, b) => b[0] - a[0]);
  let out = src;
  for (const [s, e, r] of edits) out = out.slice(0, s) + r + out.slice(e);
  if (!/import \{[^}]*\bt\b[^}]*\} from '[^']*lib\/i18n'/.test(out)) {
    const rel = path.relative(path.dirname(file), path.join(__dirname, '../src/lib/i18n')).replace(/\\/g, '/');
    const spec = rel.startsWith('.') ? rel : './' + rel;
    const imports = [...out.matchAll(/^import [^;]*;[ \t]*$/gm)];
    const last = imports[imports.length - 1];
    const at = last ? last.index + last[0].length : 0;
    out = out.slice(0, at) + `\nimport { t } from '${spec}';` + out.slice(at);
  }
  fs.writeFileSync(file, out);
  console.log(`${file}: ${edits.length} wrapped${skipped.length ? `; check by hand: ${JSON.stringify(skipped)}` : ''}`);
}
