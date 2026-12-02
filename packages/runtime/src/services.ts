import type { ServiceRegistry } from "@nabasolution/core";

export class ServiceContainer implements ServiceRegistry {
  private readonly values = new Map<string, unknown>();

  set<T>(name: string, value: T): void {
    this.values.set(name, value);
  }

  get<T>(name: string): T {
    const value = this.values.get(name);
    if (value === undefined) {
      throw new Error(`Service "${name}" is not registered`);
    }
    return value as T;
  }

  tryGet<T>(name: string): T | undefined {
    return this.values.get(name) as T | undefined;
  }

  has(name: string): boolean {
    return this.values.has(name);
  }

  names(): string[] {
    return [...this.values.keys()].sort();
  }
}
