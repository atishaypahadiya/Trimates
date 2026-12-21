// Kerckhoffs fixture. Local only, never deployed, never installed.
// ORM shape, no database: create and update return what they were given.
const model = () => ({ create: async (data) => data, update: async (id, data) => ({ id, ...data }), findById: async (id) => ({ id }) });
export const Order = model();
export const Profile = model();
export const CartItem = model();
