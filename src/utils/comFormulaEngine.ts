import { ATTENDANCE_SUMMARY_VARIABLE_MAP } from './attendanceUtils';

/**
 * Default Excel-style COM Formula as mandated by system specifications:
 * COM = IF((ROUNDDOWN((Days Worked+Absent)/7,0)-ROUNDDOWN((AL+CL+SL)/6,0)-Absent)<=0,0,(ROUNDDOWN((Days Worked+Absent)/7,0)-ROUNDDOWN((AL+CL+SL)/6,0)-Absent))
 */
export const DEFAULT_COM_FORMULA =
  'COM = IF((ROUNDDOWN((Days Worked+Absent)/7,0)-ROUNDDOWN((AL+CL+SL)/6,0)-Absent)<=0,0,(ROUNDDOWN((Days Worked+Absent)/7,0)-ROUNDDOWN((AL+CL+SL)/6,0)-Absent))';

/**
 * Authoritative Map of allowed display variable names and internal keys.
 */
export const ALLOWED_FORMULA_VARIABLES: Record<string, string> = {
  'Days Worked': 'daysWorked',
  'DaysWorked': 'daysWorked',
  'daysWorked': 'daysWorked',
  'Absent': 'absent',
  'absent': 'absent',
  'AL': 'al',
  'al': 'al',
  'CL': 'cl',
  'cl': 'cl',
  'SL': 'sl',
  'sl': 'sl',
  'P': 'p',
  'p': 'p',
  'OD': 'od',
  'od': 'od',
  'MO': 'mo',
  'mo': 'mo',
  'GL': 'gl',
  'gl': 'gl',
  'LWP': 'lwp',
  'lwp': 'lwp',
  'Working Days': 'workingDays',
  'WorkingDays': 'workingDays',
  'workingDays': 'workingDays',
  'Com': 'com',
  'COM': 'com',
  'com': 'com',
};

/**
 * List of user-selectable variable chips for UI editor.
 */
export const DISPLAY_VARIABLE_CHIPS = [
  'Days Worked',
  'Absent',
  'AL',
  'CL',
  'SL',
  'P',
  'OD',
  'MO',
  'GL',
  'LWP',
  'Working Days',
];

export const SUPPORTED_FUNCTIONS = ['IF', 'ROUNDDOWN', 'ROUND', 'INT', 'FLOOR', 'CEIL', 'ABS', 'MAX', 'MIN'];

export type ASTNode =
  | { type: 'Number'; value: number }
  | { type: 'Variable'; rawName: string; canonicalKey: string }
  | { type: 'BinaryOp'; op: string; left: ASTNode; right: ASTNode }
  | { type: 'UnaryOp'; op: string; expr: ASTNode }
  | { type: 'FunctionCall'; name: string; args: ASTNode[] };

type TokenType = 'NUMBER' | 'FUNCTION' | 'VARIABLE' | 'OPERATOR' | 'PUNCTUATION' | 'UNKNOWN';

interface Token {
  type: TokenType;
  value: string;
  position: number;
}

/**
 * Normalizes formula text by stripping optional leading "COM =" assignment prefix.
 */
export function normalizeFormulaText(input: string): string {
  let text = input.trim();
  if (/^COM\s*=/i.test(text)) {
    text = text.replace(/^COM\s*=/i, '').trim();
  }
  return text;
}

/**
 * Safe, strict Lexical Analyzer for formula tokens.
 */
function tokenizeFormula(formulaStr: string): { tokens: Token[]; errors: string[] } {
  const normalized = normalizeFormulaText(formulaStr);
  const tokens: Token[] = [];
  const errors: string[] = [];
  let i = 0;

  // Sorted variable keys longest to shortest to avoid partial matches (e.g. "Days Worked" before "Days")
  const varKeys = Object.keys(ALLOWED_FORMULA_VARIABLES).sort((a, b) => b.length - a.length);

  while (i < normalized.length) {
    const ch = normalized[i];

    // Skip whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Punctuation
    if (ch === '(' || ch === ')' || ch === ',') {
      tokens.push({ type: 'PUNCTUATION', value: ch, position: i });
      i++;
      continue;
    }

    // Multi-char operators
    const twoChars = normalized.substring(i, i + 2);
    if (['<=', '>=', '==', '!='].includes(twoChars)) {
      tokens.push({ type: 'OPERATOR', value: twoChars, position: i });
      i += 2;
      continue;
    }

    // Single-char operators
    if (['+', '-', '*', '/', '<', '>', '='].includes(ch)) {
      tokens.push({ type: 'OPERATOR', value: ch, position: i });
      i++;
      continue;
    }

    // Numbers
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(normalized[i + 1] || ''))) {
      let numStr = '';
      const startPos = i;
      while (i < normalized.length && (/\d/.test(normalized[i]) || normalized[i] === '.')) {
        numStr += normalized[i];
        i++;
      }
      if (isNaN(Number(numStr))) {
        errors.push(`Invalid number literal "${numStr}" at position ${startPos}`);
      } else {
        tokens.push({ type: 'NUMBER', value: numStr, position: startPos });
      }
      continue;
    }

    // Try matching supported functions first
    let matchedFunc = false;
    for (const func of SUPPORTED_FUNCTIONS) {
      const sub = normalized.substring(i);
      const funcRegex = new RegExp(`^${func}\\b`, 'i');
      if (funcRegex.test(sub)) {
        tokens.push({ type: 'FUNCTION', value: func.toUpperCase(), position: i });
        i += func.length;
        matchedFunc = true;
        break;
      }
    }
    if (matchedFunc) continue;

    // Try matching known variables
    let matchedVar = false;
    for (const varKey of varKeys) {
      const sub = normalized.substring(i);
      // Escape regex special chars if any
      const escapedKey = varKey.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
      const varRegex = new RegExp(`^${escapedKey}\\b`, 'i');
      if (varRegex.test(sub)) {
        tokens.push({ type: 'VARIABLE', value: varKey, position: i });
        i += varKey.length;
        matchedVar = true;
        break;
      }
    }
    if (matchedVar) continue;

    // Unrecognized word identifier or symbol
    let wordStr = '';
    const startPos = i;
    while (i < normalized.length && /[a-zA-Z0-9_]/.test(normalized[i])) {
      wordStr += normalized[i];
      i++;
    }

    if (wordStr.length > 0) {
      errors.push(
        `Undefined variable or unsupported function "${wordStr}" at position ${startPos}. Allowed variables: ${DISPLAY_VARIABLE_CHIPS.join(', ')}.`
      );
    } else {
      errors.push(`Unexpected symbol "${ch}" at position ${i}`);
      i++;
    }
  }

  // Check for invalid consecutive operators and trailing operator
  for (let j = 0; j < tokens.length - 1; j++) {
    if (tokens[j].type === 'OPERATOR' && tokens[j + 1].type === 'OPERATOR') {
      errors.push(`Invalid operator placement "${tokens[j].value}${tokens[j + 1].value}" at position ${tokens[j + 1].position}.`);
    }
  }

  if (tokens.length > 0 && tokens[tokens.length - 1].type === 'OPERATOR') {
    errors.push(`Formula cannot end with trailing operator "${tokens[tokens.length - 1].value}".`);
  }

  return { tokens, errors };
}

/**
 * Recursive Descent Parser for building AST from Tokens.
 */
class FormulaParser {
  private tokens: Token[];
  private current = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private isAtEnd(): boolean {
    return this.current >= this.tokens.length;
  }

  private peek(): Token | null {
    return this.tokens[this.current] || null;
  }

  private advance(): Token {
    const t = this.tokens[this.current];
    this.current++;
    return t;
  }

  private match(type: TokenType, value?: string): boolean {
    const t = this.peek();
    if (!t) return false;
    if (t.type !== type) return false;
    if (value !== undefined && t.value.toUpperCase() !== value.toUpperCase()) return false;
    this.advance();
    return true;
  }

  private expect(type: TokenType, value?: string, errorMessage?: string): Token {
    const t = this.peek();
    if (!t) {
      throw new Error(errorMessage || `Unexpected end of formula. Expected ${value || type}.`);
    }
    if (t.type !== type || (value !== undefined && t.value.toUpperCase() !== value.toUpperCase())) {
      throw new Error(errorMessage || `Syntax error at position ${t.position}: Expected "${value || type}", got "${t.value}".`);
    }
    return this.advance();
  }

  public parse(): ASTNode {
    if (this.tokens.length === 0) {
      throw new Error('Formula expression cannot be empty.');
    }
    const ast = this.parseComparison();
    if (!this.isAtEnd()) {
      const extra = this.peek();
      throw new Error(`Unexpected token "${extra?.value}" at position ${extra?.position}. Check parentheses or operators.`);
    }
    return ast;
  }

  // Precedence level 1: Comparison operators (<=, >=, ==, !=, =, <, >)
  private parseComparison(): ASTNode {
    let left = this.parseAdditive();

    while (!this.isAtEnd()) {
      const t = this.peek();
      if (t && t.type === 'OPERATOR' && ['<=', '>=', '==', '!=', '=', '<', '>'].includes(t.value)) {
        const op = this.advance().value;
        const right = this.parseAdditive();
        left = { type: 'BinaryOp', op, left, right };
      } else {
        break;
      }
    }

    return left;
  }

  // Precedence level 2: Additive operators (+, -)
  private parseAdditive(): ASTNode {
    let left = this.parseMultiplicative();

    while (!this.isAtEnd()) {
      const t = this.peek();
      if (t && t.type === 'OPERATOR' && ['+', '-'].includes(t.value)) {
        const op = this.advance().value;
        const right = this.parseMultiplicative();
        left = { type: 'BinaryOp', op, left, right };
      } else {
        break;
      }
    }

    return left;
  }

  // Precedence level 3: Multiplicative operators (*, /)
  private parseMultiplicative(): ASTNode {
    let left = this.parseUnary();

    while (!this.isAtEnd()) {
      const t = this.peek();
      if (t && t.type === 'OPERATOR' && ['*', '/'].includes(t.value)) {
        const op = this.advance().value;
        const right = this.parseUnary();
        left = { type: 'BinaryOp', op, left, right };
      } else {
        break;
      }
    }

    return left;
  }

  // Precedence level 4: Unary (+, -)
  private parseUnary(): ASTNode {
    const t = this.peek();
    if (t && t.type === 'OPERATOR' && ['+', '-'].includes(t.value)) {
      const op = this.advance().value;
      const expr = this.parseUnary();
      return { type: 'UnaryOp', op, expr };
    }
    return this.parsePrimary();
  }

  // Precedence level 5: Primary (Numbers, Variables, Parentheses, Functions)
  private parsePrimary(): ASTNode {
    const t = this.peek();
    if (!t) {
      throw new Error('Unexpected end of formula.');
    }

    // Number
    if (t.type === 'NUMBER') {
      this.advance();
      return { type: 'Number', value: Number(t.value) };
    }

    // Variable
    if (t.type === 'VARIABLE') {
      this.advance();
      const canonicalKey = ALLOWED_FORMULA_VARIABLES[t.value] || t.value;
      return { type: 'Variable', rawName: t.value, canonicalKey };
    }

    // Function call
    if (t.type === 'FUNCTION') {
      const funcToken = this.advance();
      this.expect('PUNCTUATION', '(', `Missing opening parenthesis "(" after function ${funcToken.value}.`);
      const args: ASTNode[] = [];

      if (!this.match('PUNCTUATION', ')')) {
        do {
          args.push(this.parseComparison());
        } while (this.match('PUNCTUATION', ','));
        this.expect('PUNCTUATION', ')', `Missing closing parenthesis ")" for function ${funcToken.value}.`);
      }

      const funcName = funcToken.value.toUpperCase();
      if (funcName === 'IF' && (args.length < 2 || args.length > 3)) {
        throw new Error(`IF function requires 2 or 3 arguments: IF(condition, valueIfTrue, valueIfFalse). Provided: ${args.length}.`);
      }
      if (funcName === 'ROUNDDOWN' && (args.length < 1 || args.length > 2)) {
        throw new Error(`ROUNDDOWN function requires 1 or 2 arguments: ROUNDDOWN(number, digits). Provided: ${args.length}.`);
      }

      return { type: 'FunctionCall', name: funcName, args };
    }

    // Parenthesized expression
    if (t.type === 'PUNCTUATION' && t.value === '(') {
      this.advance();
      const expr = this.parseComparison();
      this.expect('PUNCTUATION', ')', 'Mismatched parentheses: Missing closing parenthesis ")".');
      return expr;
    }

    throw new Error(`Unexpected token "${t.value}" at position ${t.position}.`);
  }
}

/**
 * Evaluates an AST Node against variable context safely.
 */
function evaluateAST(node: ASTNode, vars: Record<string, number>): number {
  switch (node.type) {
    case 'Number':
      return node.value;

    case 'Variable': {
      const val = vars[node.canonicalKey] ?? vars[node.rawName];
      return typeof val === 'number' && !isNaN(val) ? val : 0;
    }

    case 'UnaryOp': {
      const val = evaluateAST(node.expr, vars);
      return node.op === '-' ? -val : val;
    }

    case 'BinaryOp': {
      const left = evaluateAST(node.left, vars);
      const right = evaluateAST(node.right, vars);

      switch (node.op) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          return right === 0 ? 0 : left / right;
        case '<=':
          return left <= right ? 1 : 0;
        case '>=':
          return left >= right ? 1 : 0;
        case '==':
        case '=':
          return left === right ? 1 : 0;
        case '!=':
          return left !== right ? 1 : 0;
        case '<':
          return left < right ? 1 : 0;
        case '>':
          return left > right ? 1 : 0;
        default:
          return 0;
      }
    }

    case 'FunctionCall': {
      const evaluatedArgs = node.args.map((arg) => evaluateAST(arg, vars));

      switch (node.name) {
        case 'IF': {
          const condition = evaluatedArgs[0];
          const valTrue = evaluatedArgs[1];
          const valFalse = evaluatedArgs.length > 2 ? evaluatedArgs[2] : 0;
          return condition !== 0 ? valTrue : valFalse;
        }

        case 'ROUNDDOWN': {
          const val = evaluatedArgs[0];
          const digits = evaluatedArgs[1] || 0;
          const factor = Math.pow(10, digits);
          return val >= 0 ? Math.floor(val * factor) / factor : Math.ceil(val * factor) / factor;
        }

        case 'ROUND': {
          const val = evaluatedArgs[0];
          const digits = evaluatedArgs[1] || 0;
          const factor = Math.pow(10, digits);
          return Math.round(val * factor) / factor;
        }

        case 'INT':
        case 'FLOOR':
          return Math.floor(evaluatedArgs[0]);

        case 'CEIL':
          return Math.ceil(evaluatedArgs[0]);

        case 'ABS':
          return Math.abs(evaluatedArgs[0]);

        case 'MAX':
          return Math.max(...evaluatedArgs);

        case 'MIN':
          return Math.min(...evaluatedArgs);

        default:
          return 0;
      }
    }
  }
}

/**
 * Validates formula syntax, variables, parentheses, and operators without using eval().
 */
export function validateComFormula(formulaText: string): {
  isValid: boolean;
  error?: string;
  ast?: ASTNode;
} {
  if (!formulaText || !formulaText.trim()) {
    return { isValid: false, error: 'Formula cannot be empty.' };
  }

  const { tokens, errors } = tokenizeFormula(formulaText);
  if (errors.length > 0) {
    return { isValid: false, error: errors[0] };
  }

  // Parentheses balance check
  let parenCount = 0;
  for (const t of tokens) {
    if (t.type === 'PUNCTUATION' && t.value === '(') parenCount++;
    if (t.type === 'PUNCTUATION' && t.value === ')') parenCount--;
    if (parenCount < 0) {
      return { isValid: false, error: 'Mismatched parentheses: Found extra closing parenthesis ")".' };
    }
  }
  if (parenCount !== 0) {
    return { isValid: false, error: 'Mismatched parentheses: Missing closing parenthesis ")".' };
  }

  try {
    const parser = new FormulaParser(tokens);
    const ast = parser.parse();

    // Dry-run evaluation with test variables
    const sampleVars: Record<string, number> = {
      daysWorked: 28,
      absent: 0,
      al: 0,
      cl: 0,
      sl: 0,
      p: 28,
      od: 0,
      mo: 0,
      gl: 0,
      lwp: 0,
      workingDays: 30,
      com: 0,
    };

    const res = evaluateAST(ast, sampleVars);
    if (typeof res !== 'number' || isNaN(res)) {
      return { isValid: false, error: 'Formula produces non-numeric result or division by zero error.' };
    }

    return { isValid: true, ast };
  } catch (err: any) {
    return { isValid: false, error: err?.message || 'Formula validation failed.' };
  }
}

/**
 * Evaluates COM formula safely using the formula AST engine.
 * Never uses eval() or dynamic code execution.
 */
export function evaluateComFormula(
  formulaText: string | undefined | null,
  variables: {
    'Days Worked'?: number;
    daysWorked?: number;
    Absent?: number;
    absent?: number;
    AL?: number;
    al?: number;
    CL?: number;
    cl?: number;
    SL?: number;
    sl?: number;
    P?: number;
    p?: number;
    OD?: number;
    od?: number;
    MO?: number;
    mo?: number;
    GL?: number;
    gl?: number;
    LWP?: number;
    lwp?: number;
    'Working Days'?: number;
    workingDays?: number;
    Com?: number;
    com?: number;
  }
): number {
  const effectiveFormula = formulaText && formulaText.trim() ? formulaText : DEFAULT_COM_FORMULA;

  const validation = validateComFormula(effectiveFormula);
  if (!validation.isValid || !validation.ast) {
    console.warn('Fallback to standard COM calculation due to invalid custom formula:', validation.error);
    // Fallback standard Excel calculation
    const daysWorkedVal = Number(variables['Days Worked'] ?? variables['daysWorked']) || 0;
    const absentVal = Number(variables['Absent'] ?? variables['absent']) || 0;
    const alVal = Number(variables['AL'] ?? variables['al']) || 0;
    const clVal = Number(variables['CL'] ?? variables['cl']) || 0;
    const slVal = Number(variables['SL'] ?? variables['sl']) || 0;

    const part1 = Math.floor((daysWorkedVal + absentVal) / 7);
    const part2 = Math.floor((alVal + clVal + slVal) / 6);
    const raw = part1 - part2 - absentVal;
    return raw <= 0 ? 0 : raw;
  }

  // Construct standardized variables dict
  const vars: Record<string, number> = {
    daysWorked: Number(variables['Days Worked'] ?? variables['daysWorked']) || 0,
    absent: Number(variables['Absent'] ?? variables['absent']) || 0,
    al: Number(variables['AL'] ?? variables['al']) || 0,
    cl: Number(variables['CL'] ?? variables['cl']) || 0,
    sl: Number(variables['SL'] ?? variables['sl']) || 0,
    p: Number(variables['P'] ?? variables['p']) || 0,
    od: Number(variables['OD'] ?? variables['od']) || 0,
    mo: Number(variables['MO'] ?? variables['mo']) || 0,
    gl: Number(variables['GL'] ?? variables['gl']) || 0,
    lwp: Number(variables['LWP'] ?? variables['lwp']) || 0,
    workingDays: Number(variables['Working Days'] ?? variables['workingDays']) || 0,
    com: Number(variables['Com'] ?? variables['com']) || 0,
  };

  const rawResult = evaluateAST(validation.ast, vars);
  // Ensure non-negative COM if original formula logic expects it, or exact evaluated number
  return rawResult <= 0 ? 0 : rawResult;
}
