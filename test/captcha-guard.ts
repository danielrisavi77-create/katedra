import ts from 'typescript'

/**
 * Gard: svaki Supabase Auth poziv koji GoTrue štiti captchom prosljeđuje captchaToken.
 *
 * Vidi supabase-js pozive (i preko varijable ili destrukturiranja), izravne Auth REST putanje i
 * pozive vlastitih ruta koje takav poziv rade. Ne vidi naziv metode ni putanju složenu iz varijabli.
 */
export interface SourceFile { path: string; text: string }

/** Metoda -> indeks argumenta i put do captchaToken u njemu. */
const PROTECTED: Record<string, { arg: number; nested: boolean }> = {
  signInWithPassword: { arg: 0, nested: true },
  signUp: { arg: 0, nested: true },
  signInWithOtp: { arg: 0, nested: true },
  signInAnonymously: { arg: 0, nested: true },
  signInWithSSO: { arg: 0, nested: true },
  signInWithWeb3: { arg: 0, nested: true },
  resend: { arg: 0, nested: true },
  resetPasswordForEmail: { arg: 1, nested: false },
}
const REST = /\/auth\/v1\/(signup|otp|recover|resend|magiclink|sso|token\?grant_type=password)/
const EMPTY = /^(undefined|null|void 0|''|"")$/

const nameOf = (node: ts.PropertyName | ts.BindingName | undefined) =>
  node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : ''

/** Ima li objekt svojstvo `name`, izravno ili kroz (uvjetni) spread. */
function property(node: ts.Node | undefined, name: string): ts.Expression | undefined {
  if (!node) return undefined
  if (ts.isParenthesizedExpression(node)) return property(node.expression, name)
  if (ts.isConditionalExpression(node)) return property(node.whenTrue, name) ?? property(node.whenFalse, name)
  if (!ts.isObjectLiteralExpression(node)) return undefined
  for (const p of node.properties) {
    if (ts.isPropertyAssignment(p) && nameOf(p.name) === name) return p.initializer
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) return p.name
    if (ts.isSpreadAssignment(p)) {
      const found = property(p.expression, name)
      if (found) return found
    }
  }
  return undefined
}

function sendsToken(object: ts.Node | undefined): boolean {
  const value = property(object, 'captchaToken')
  return !!value && !EMPTY.test(value.getText())
}

export function captchaGuard(files: SourceFile[]) {
  const problems: string[] = []
  const calls: string[] = []
  const routes = new Set<string>()
  const parsed = files.map(({ path, text }) => ({ path, source: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX) }))

  const walk = (node: ts.Node, visit: (n: ts.Node) => void) => { visit(node); ts.forEachChild(node, (c) => walk(c, visit)) }

  for (const { path, source } of parsed) {
    walk(source, (node) => {
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
        if (REST.test(node.text)) problems.push(`${path}: izravan Auth REST poziv ${REST.exec(node.text)![0]}`)
        return
      }
      if (ts.isBindingElement(node)) {
        const name = nameOf(node.propertyName as ts.PropertyName) || nameOf(node.name)
        if (name in PROTECTED) problems.push(`${path}: ${name} izdvojen iz klijenta, poziv se ne može provjeriti`)
        return
      }
      const method = ts.isPropertyAccessExpression(node) ? node.name.text
        : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : ''
      if (!Object.hasOwn(PROTECTED, method)) return
      if (!ts.isCallExpression(node.parent) || node.parent.expression !== node) {
        problems.push(`${path}: ${method} izdvojen iz klijenta, poziv se ne može provjeriti`)
        return
      }
      calls.push(`${path}: ${method}`)
      const route = /^app(\/api\/.+)\/route\.[jt]sx?$/.exec(path)
      if (route) routes.add(route[1])
      const { arg, nested } = PROTECTED[method]
      const target = node.parent.arguments[arg]
      if (!sendsToken(nested ? property(target, 'options') : target)) problems.push(`${path}: ${method} bez captchaToken`)
    })
  }

  for (const { path, source } of parsed) {
    walk(source, (node) => {
      if (!ts.isCallExpression(node) || !node.arguments[0] || !ts.isStringLiteralLike(node.arguments[0])) return
      const url = node.arguments[0].text
      if (!routes.has(url)) return
      calls.push(`${path}: ${url}`)
      let sent = false
      node.arguments.slice(1).forEach((a) => walk(a, (n) => { if (sendsToken(n)) sent = true }))
      if (!sent) problems.push(`${path}: ${url} bez captchaToken`)
    })
  }
  return { problems, calls: calls.sort() }
}
