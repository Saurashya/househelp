import type { TransactionHost } from '@househelp/db';

/**
 * Runs the method inside a transaction, joining one if it is already in flight (§7).
 *
 * KNOWN TRAP: calling a decorated method from within the same class bypasses the
 * decorator entirely — it is a `this`-bound call, not a proxied one. Either cross a
 * service boundary or call `this.txHost.run()` explicitly. This is the classic way
 * the pattern silently breaks.
 */
export function Transactional(): MethodDecorator {
  return (_target, _key, descriptor: PropertyDescriptor) => {
    const original = descriptor.value as (...args: unknown[]) => Promise<unknown>;

    descriptor.value = function (this: { txHost?: TransactionHost }, ...args: unknown[]) {
      const host = this.txHost;
      if (!host) throw new Error('@Transactional requires an injected TransactionHost');
      return host.run(() => original.apply(this, args));
    };

    return descriptor;
  };
}
