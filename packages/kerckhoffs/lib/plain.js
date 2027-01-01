// What is open of a finding where the code settles all it can: nothing that
// was seen of this one, and only what no reader of code can see.
export const PLAIN = {
  'auth-rate-limit': 'what the app itself runs before it was read and holds no limit, and one set outside this code, at a proxy or the host, would not show here',
};
export const isPlain = (why) => Object.values(PLAIN).includes(why);
