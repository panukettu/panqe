/**
 * Just enough Objective-C runtime for the main process to reach WebKit
 * settings Electrobun doesn't expose. macOS only.
 *
 * Bun's FFI has no variadic functions, so objc_msgSend is bound once per
 * call signature. Ids, classes and selectors are pointers; BOOL is one byte.
 */
import { dlopen, FFIType, type Pointer } from "bun:ffi";

const LIBOBJC = "/usr/lib/libobjc.A.dylib";

const runtime = dlopen(LIBOBJC, {
  objc_getClass: { args: [FFIType.ptr], returns: FFIType.ptr },
  sel_registerName: { args: [FFIType.ptr], returns: FFIType.ptr },
  object_getClass: { args: [FFIType.ptr], returns: FFIType.ptr },
  class_getInstanceVariable: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
  object_getIvar: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
  objc_autoreleasePoolPush: { args: [], returns: FFIType.ptr },
  objc_autoreleasePoolPop: { args: [FFIType.ptr], returns: FFIType.void },
}).symbols;

type Id = Pointer | null;
/** Pointer-sized arguments: objects, selectors, or buffers Bun passes by address. */
type Ref = Id | ArrayBufferView;

/** objc_msgSend bound as `returns f(id, SEL, ...args)`; `Fn` is its JS type. */
const msgSend = <Fn>(args: FFIType[], returns: FFIType): Fn =>
  dlopen(LIBOBJC, { objc_msgSend: { args: [FFIType.ptr, FFIType.ptr, ...args], returns } }).symbols
    .objc_msgSend as unknown as Fn;

export const send = {
  /** `id f(id, SEL)`: getters, class methods without arguments. */
  id: msgSend<(self: Id, op: Id) => Id>([], FFIType.ptr),
  /** `id f(id, SEL, id)`. */
  idWithId: msgSend<(self: Id, op: Id, a: Ref) => Id>([FFIType.ptr], FFIType.ptr),
  /** `id f(id, SEL, NSUInteger)`: objectAtIndex:. */
  idWithIndex: msgSend<(self: Id, op: Id, i: number) => Id>([FFIType.u64], FFIType.ptr),
  /** `NSUInteger f(id, SEL)`: count. */
  index: msgSend<(self: Id, op: Id) => number>([], FFIType.u64_fast),
  /** `const char * f(id, SEL)`: UTF8String. */
  cstring: msgSend<(self: Id, op: Id) => { toString(): string } | null>([], FFIType.cstring),
  /** `BOOL f(id, SEL)`: isActive, isHidden. */
  bool: msgSend<(self: Id, op: Id) => boolean>([], FFIType.bool),
  /** `BOOL f(id, SEL, id)`: respondsToSelector:, isKindOfClass:, _isEnabledForFeature:. */
  boolWithId: msgSend<(self: Id, op: Id, a: Ref) => boolean>([FFIType.ptr], FFIType.bool),
  /** `void f(id, SEL)`. */
  void: msgSend<(self: Id, op: Id) => void>([], FFIType.void),
  /** `void f(id, SEL, id)`. */
  voidWithId: msgSend<(self: Id, op: Id, a: Ref) => void>([FFIType.ptr], FFIType.void),
  /** `void f(id, SEL, void *, NSInteger)`: setArgument:atIndex:. */
  voidWithPtrIndex: msgSend<(self: Id, op: Id, a: Ref, i: number) => void>(
    [FFIType.ptr, FFIType.i64],
    FFIType.void,
  ),
  /** `void f(id, SEL, SEL, id, BOOL)`: performSelectorOnMainThread:withObject:waitUntilDone:. */
  voidWithSelIdBool: msgSend<(self: Id, op: Id, a: Id, b: Id, wait: boolean) => void>(
    [FFIType.ptr, FFIType.ptr, FFIType.bool],
    FFIType.void,
  ),
  /** `void f(id, SEL, BOOL, id)`: _setEnabled:forFeature:. */
  voidWithBoolId: msgSend<(self: Id, op: Id, b: boolean, a: Id) => void>(
    [FFIType.bool, FFIType.ptr],
    FFIType.void,
  ),
};

const cString = (text: string) => Buffer.from(`${text}\0`);

const classes = new Map<string, Pointer>();
export const cls = (name: string): Pointer | null => {
  const cached = classes.get(name);
  if (cached !== undefined) return cached;
  const ptr = runtime.objc_getClass(cString(name)) as Id;
  if (ptr !== null) classes.set(name, ptr);
  return ptr;
};

const selectors = new Map<string, Pointer | null>();
export const sel = (name: string): Pointer | null => {
  if (!selectors.has(name)) selectors.set(name, runtime.sel_registerName(cString(name)) as Id);
  return selectors.get(name) ?? null;
};

/** An object-typed instance variable's value, or null if the class has no such ivar. */
export const ivar = (object: Id, name: string): Id => {
  if (object === null) return null;
  const variable = runtime.class_getInstanceVariable(
    runtime.object_getClass(object) as Id,
    cString(name),
  ) as Id;
  return variable === null ? null : (runtime.object_getIvar(object, variable) as Id);
};

export const isKindOf = (object: Id, className: string) =>
  object !== null && send.boolWithId(object, sel("isKindOfClass:"), cls(className));

export const responds = (target: Pointer | null, selector: string) =>
  target !== null && send.boolWithId(target, sel("respondsToSelector:"), sel(selector));

/** An NSString's text, or "" for nil. */
export const text = (nsString: Id): string =>
  nsString === null ? "" : (send.cstring(nsString, sel("UTF8String"))?.toString() ?? "");

/** Run `body` inside an autorelease pool, so objects autoreleased on this thread are freed after it. */
export const withPool = <T>(body: () => T): T => {
  const pool = runtime.objc_autoreleasePoolPush();
  try {
    return body();
  } finally {
    runtime.objc_autoreleasePoolPop(pool);
  }
};

/** An NSInvocation argument: a BOOL or an object. */
export type Arg = { bool: boolean } | { id: Pointer | null };

const argBuffer = (arg: Arg) =>
  "bool" in arg ? new Uint8Array([arg.bool ? 1 : 0]) : new BigUint64Array([BigInt(arg.id ?? 0)]);

/**
 * Send `selector` to `target` on the AppKit main thread and wait for it, for
 * APIs that must not run on the worker thread Electrobun gives the main
 * process. Returns the object result (null for nil or void methods). The
 * invocation retains its arguments and result until the surrounding pool
 * (see `withPool`) drains.
 */
export const onMainThread = (
  target: Pointer,
  selector: string,
  args: Arg[] = [],
  returnsObject = false,
): Pointer | null => {
  const method = sel(selector);
  const signature = send.idWithId(target, sel("methodSignatureForSelector:"), method);
  if (signature === null) throw new Error(`no method ${selector}`);
  const invocation = send.idWithId(
    cls("NSInvocation"),
    sel("invocationWithMethodSignature:"),
    signature,
  );
  if (invocation === null) throw new Error(`could not build an invocation for ${selector}`);
  send.voidWithId(invocation, sel("setTarget:"), target);
  send.voidWithId(invocation, sel("setSelector:"), method);
  args.forEach((arg, i) =>
    send.voidWithPtrIndex(invocation, sel("setArgument:atIndex:"), argBuffer(arg), i + 2),
  );
  send.void(invocation, sel("retainArguments"));
  send.voidWithSelIdBool(
    invocation,
    sel("performSelectorOnMainThread:withObject:waitUntilDone:"),
    sel("invoke"),
    null,
    true,
  );
  if (!returnsObject) return null;
  const result = new BigUint64Array(1);
  send.voidWithId(invocation, sel("getReturnValue:"), result);
  return result[0] ? (Number(result[0]) as Pointer) : null;
};
