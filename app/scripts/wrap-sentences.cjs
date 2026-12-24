// One-off helper: wrap remaining English sentences in string literals (errors, alerts, notices).
// Inside functions: t('...'). At module level (constants): tk('...'), shown later with t(value).
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const SENTENCE = /^[A-Z][a-z’']*([ ,][^\s]+){2,}|^[A-Z][^]*[.?!]$/;
const DIALOG = /^(confirmAsync|notify|Alert\.alert)$/;
function q(s) { return "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"; }

for (const file of process.argv.slice(2)) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  let needT = false, needTk = false;

  function inFunction(n) {
    for (let p = n.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return true;
    return false;
  }
  function excluded(n) {
    const p = n.parent;
    if (!p) return true;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p)) return true;
    if (ts.isPropertyAssignment(p) && p.name === n) return true;
    if (ts.isBinaryExpression(p) && /^[!=]==?$/.test(p.operatorToken.getText(sf))) return true;
    if (ts.isCaseClause(p) || ts.isElementAccessExpression(p)) return true;
    if (ts.isCallExpression(p)) {
      const c = p.expression.getText(sf);
      if (/^(t|tk|require|console\.\w+|router\.\w+|AsyncStorage\.\w+|SecureStore\.\w+)$/.test(c)) return true;
    }
    if (ts.isJsxAttribute(p)) return true; // wrap-t.cjs decides which attributes people see
    return false;
  }
  function dialogArg(n) {
    const p = n.parent;
    return p && ts.isCallExpression(p) && DIALOG.test(p.expression.getText(sf)) && p.arguments.includes(n);
  }
  (function visit(n) {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !excluded(n)
        && (SENTENCE.test(n.text) || (dialogArg(n) && /[A-Za-z]{2,}/.test(n.text)))) {
      if (inFunction(n)) { edits.push([n.getStart(sf), n.end, `t(${q(n.text)})`]); needT = true; }
      else { edits.push([n.getStart(sf), n.end, `tk(${q(n.text)})`]); needTk = true; }
      return;
    }
    ts.forEachChild(n, visit);
  })(sf);
  if (!edits.length) continue;
  edits.sort((a, b) => b[0] - a[0]);
  let out = src;
  for (const [s, e, r] of edits) out = out.slice(0, s) + r + out.slice(e);
  // imports
  const rel0 = path.relative(path.dirname(file), path.join(__dirname, '../src/lib/i18n')).replace(/\\/g, '/');
  const spec = rel0 === '' ? '.' : rel0.startsWith('.') ? rel0 : './' + rel0;
  const want = [needT && 't', needTk && 'tk'].filter(Boolean);
  const re = new RegExp(`import \\{ ([^}]*) \\} from '${spec.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}';`);
  const m = out.match(re);
  if (m) {
    const names = new Set(m[1].split(',').map((x) => x.trim()));
    want.forEach((w) => names.add(w));
    out = out.replace(m[0], `import { ${[...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join(', ')} } from '${spec}';`);
  } else {
    const imports = [...out.matchAll(/^import [^;]*;[ \t]*$/gm)];
    const last = imports[imports.length - 1];
    const at = last ? last.index + last[0].length : 0;
    out = out.slice(0, at) + `\nimport { ${want.join(', ')} } from '${spec}';` + out.slice(at);
  }
  fs.writeFileSync(file, out);
  console.log(`${file}: ${edits.length}`);
}
