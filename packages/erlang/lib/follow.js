// Following a value to where it is made, across what a project does with a
// client: a variable, a function that returns it, a property of an object or
// a class, a parameter a caller fills.

import { ts } from './program.js';
import { unwrap, declOf } from './resolve.js';
import { functionOf } from './handlers.js';

const MAX = 10;
const EITHER = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.EqualsToken]);
const classOf = (n) => { for (; n; n = n.parent) if (ts.isClassLike(n)) return n; return null; };

// made(e) and typed(text) give what they recognise, or null. The result asks
// both of an expression and of all it may come from: the first answer, or null.
export function follower(cx, { made, typed }) {
  let filled = null;
  // What each parameter's function is called with, and each class made with.
  const callsOf = (fn) => {
    if (!filled) {
      filled = new Map();
      const add = (f, args) => { if (f) filled.set(f, [...(filled.get(f) ?? []), args]); };
      const visit = (n) => {
        if (ts.isCallExpression(n)) add(functionOf(cx, n.expression), [...n.arguments]);
        if (ts.isNewExpression(n) && ts.isIdentifier(unwrap(n.expression))) {
          const c = declOf(cx, unwrap(n.expression))?.decl;
          if (c && ts.isClassLike(c)) add(c.members.find(ts.isConstructorDeclaration), [...(n.arguments ?? [])]);
        }
        ts.forEachChild(n, visit);
      };
      for (const rel of cx.files.keys()) visit(cx.sourceFile(rel));
    }
    return filled.get(fn) ?? [];
  };
  const returns = (fn, depth, busy) => {
    if (!fn?.body) return null;
    if (!ts.isBlock(fn.body)) return from(fn.body, depth, busy);
    let found = null;
    const visit = (x) => { if (found || x !== fn.body && ts.isFunctionLike(x)) return; if (ts.isReturnStatement(x) && x.expression) found = from(x.expression, depth, busy); ts.forEachChild(x, visit); };
    visit(fn.body);
    return found;
  };
  const assignedTo = (cls, name, depth, busy) => {
    let found = null;
    const visit = (x) => {
      if (found) return;
      if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const l = unwrap(x.left);
        if (ts.isPropertyAccessExpression(l) && l.name.text === name && l.expression.kind === ts.SyntaxKind.ThisKeyword) found = from(x.right, depth, busy);
      }
      ts.forEachChild(x, visit);
    };
    visit(cls);
    return found;
  };
  function from(e, depth = 0, busy = new Set()) {
    e = unwrap(e);
    if (!e || depth > MAX) return null;
    const got = made(e);
    if (got) return got;
    if (ts.isAwaitExpression(e)) return from(e.expression, depth + 1, busy);
    if (ts.isConditionalExpression(e)) return from(e.whenTrue, depth + 1, busy) ?? from(e.whenFalse, depth + 1, busy);
    if (ts.isBinaryExpression(e)) return EITHER.has(e.operatorToken.kind) ? from(e.left, depth + 1, busy) ?? from(e.right, depth + 1, busy) : null;
    if (ts.isCallExpression(e)) return returns(functionOf(cx, e.expression), depth + 1, busy);
    const id = ts.isIdentifier(e) ? e : ts.isPropertyAccessExpression(e) ? e.name : null;
    const d = id && declOf(cx, id)?.decl;
    if (!d || busy.has(d)) return null;
    busy.add(d);
    try { return declared(d, depth + 1, busy); } finally { busy.delete(d); }
  }
  function declared(d, depth, busy) {
    const byType = d.type ? typed(d.type.getText()) : null;
    if (byType) return byType;
    if (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) return from(d.initializer, depth, busy);
    if (ts.isShorthandPropertyAssignment(d)) { const v = cx.checker.getShorthandAssignmentValueSymbol(d)?.valueDeclaration; return v && !busy.has(v) ? declared(v, depth, busy) : null; }
    if (ts.isPropertyDeclaration(d)) return from(d.initializer, depth, busy) ?? assignedTo(classOf(d), d.name.getText(), depth, busy);
    // this.db = db in a class of plain JavaScript declares the property.
    const cls = ts.isPropertyAccessExpression(d) || ts.isBinaryExpression(d) ? classOf(d) : null;
    const own = ts.isBinaryExpression(d) ? unwrap(d.left) : d;
    if (cls && ts.isPropertyAccessExpression(own)) return assignedTo(cls, own.name.text, depth, busy);
    if (ts.isParameter(d)) {
      const i = d.parent.parameters?.indexOf(d) ?? -1;
      for (const args of i < 0 ? [] : callsOf(d.parent)) { const got = args[i] ? from(args[i], depth, busy) : null; if (got) return got; }
      return d.initializer ? from(d.initializer, depth, busy) : null;
    }
    return null;
  }
  return (e) => from(e);
}
