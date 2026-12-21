// Kerckhoffs fixture. Local only, never deployed, never installed.
// A stand-in with the shape of zod: object(...).parse(value) returns the listed fields only.
const chain = () => new Proxy(() => chain(), { get: () => chain });
export const z = { object: (shape) => ({ parse: (v) => Object.fromEntries(Object.keys(shape).map((k) => [k, v?.[k]])) }), number: chain, string: chain, array: chain };
