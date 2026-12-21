import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";

type Field =
  | { type: "string"; enum?: readonly string[]; description?: string }
  | { type: "number" | "integer"; minimum: number; maximum: number; description?: string }
  | { type: "boolean"; description?: string };
type Input<P extends Record<string, Field>> = {
  [K in keyof P]?: P[K] extends { type: "boolean" }
    ? boolean
    : P[K] extends { enum: readonly (infer V)[] }
      ? V
      : P[K] extends { type: "string" }
        ? string
        : number;
};
export const choice = <const T extends readonly string[]>(values: T) => ({
  type: "string" as const,
  enum: values,
});
export const numberField = (minimum: number, maximum: number, integer = false) => ({
  type: integer ? ("integer" as const) : ("number" as const),
  minimum,
  maximum,
});
export const transformFields = {
  x: numberField(-100, 100),
  y: numberField(-100, 100),
  z: numberField(-100, 100),
  rotation: { ...numberField(-360, 360), description: "Y rotation in degrees" },
  scale: numberField(0.01, 5),
};
export function transformPatch({ x, y, z, rotation, scale }: Input<typeof transformFields>) {
  return {
    ...(x !== undefined && { x }),
    ...(y !== undefined && { y }),
    ...(z !== undefined && { z }),
    ...(rotation !== undefined && { yaw: (rotation * Math.PI) / 180 }),
    ...(scale !== undefined && { scale }),
  };
}

type CallOptions = { signal?: AbortSignal };
export function tool<const P extends Record<string, Field>>(
  name: string,
  description: string,
  properties: P,
  required: (keyof P & string)[],
  run: (args: Input<P>, signal?: AbortSignal) => unknown,
  readOnly = false,
) {
  return {
    name: "kaji_" + name,
    description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    annotations: { readOnlyHint: readOnly, untrustedContentHint: true },
    async execute(args: Record<string, unknown> = {}, options?: CallOptions) {
      options?.signal?.throwIfAborted();
      if (!args || typeof args !== "object" || Array.isArray(args))
        throw new Error("Expected an object");
      for (const key of required) if (!Object.hasOwn(args, key)) throw new Error("Missing " + key);
      // Older browsers expose the schema but do not enforce every constraint.
      for (const [key, value] of Object.entries(args)) {
        if (!Object.hasOwn(properties, key)) throw new Error("Unknown argument: " + key);
        const field = properties[key];
        const valid =
          field.type === "string"
            ? typeof value === "string" && (!field.enum || field.enum.includes(value))
            : field.type === "boolean"
              ? typeof value === "boolean"
              : typeof value === "number" &&
                value >= field.minimum &&
                value <= field.maximum &&
                (field.type !== "integer" || Number.isInteger(value));
        if (!valid) throw new Error("Invalid " + key);
      }
      // A follow-up tool call must see the committed selection or draft.
      return flushSync(() => run(args as Input<P>, options?.signal));
    },
  };
}

type Tool = ReturnType<typeof tool>;
type Host = {
  modelContext?: {
    registerTool: (tool: Tool, options: { signal: AbortSignal }) => void | Promise<void>;
    unregisterTool?: (name: string) => void;
  };
};

// Each component owns a fixed set of tools. Update handlers without re-registering on every edit.
export function useWebTools(tools: Tool[]) {
  const current = useRef(tools);
  useLayoutEffect(() => {
    current.current = tools;
  });
  useLayoutEffect(() => {
    const context = (document as Host).modelContext ?? (navigator as Host).modelContext;
    if (!context?.registerTool) return;
    const controller = new AbortController();
    const { signal } = controller;
    const registered: string[] = [];
    for (const [index, definition] of current.current.entries()) {
      const entry = {
        ...definition,
        execute: (args: Record<string, unknown>, options?: CallOptions) => {
          signal.throwIfAborted();
          const active=options?.signal?AbortSignal.any([options.signal,signal]):signal;
          // Browser tool runners can hide thrown errors behind a generic UnknownError.
          return current.current[index].execute(args,{signal:active}).catch((error:unknown)=>{
            active.throwIfAborted();
            return {isError:true,error:error instanceof SyntaxError?"Invalid JSON":error instanceof Error?error.message:"Tool failed"};
          });
        },
      };
      try {
        const result = context.registerTool(entry, { signal });
        if (!result) registered.push(entry.name);
        else
          void result.catch((error: unknown) => {
            if (!signal.aborted) console.warn(entry.name, error);
          });
      } catch (error) {
        console.warn(entry.name, error);
      }
    }
    return () => {
      controller.abort();
      for (const name of registered) context.unregisterTool?.(name);
    };
  }, []);
}
