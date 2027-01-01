// What is open of a finding where the code settles all it can: nothing that
// was seen of this one, and only what no reader of code can see.
export const PLAIN = {
  'auth-rate-limit': 'what the app itself runs before it was read and holds no limit, and one set outside this code, at a proxy or the host, would not show here',
  'costly-unlimited': 'what the app itself runs before it was read and holds no limit, and one set outside this code, at a proxy or in the account at the provider, would not show here',
  'limiter-spoofable-key': 'whether a proxy in front writes that header anew for each request, whatever the sender put there, is not in the code',
  // No proxy writes over what stands in a body or an address.
  'limiter-spoofable-key/field': 'whether the rest of the route gives a made-up value anything, and whether another limit counts by the address, was not followed',
};
export const isPlain = (why) => Object.values(PLAIN).includes(why);
