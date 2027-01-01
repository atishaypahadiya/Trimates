// What is open of a finding where the code settles all it can: nothing that
// was seen of this one, and only what no reader of code can see.
export const PLAIN = {
  'auth-rate-limit': 'what the app itself runs before it was read and holds no limit, and one set outside this code, at a proxy or the host, would not show here',
  'costly-unlimited': 'what the app itself runs before it was read and holds no limit, and one set outside this code, at a proxy or in the account at the provider, would not show here',
  'limiter-spoofable-key': 'whether a proxy in front writes that header anew for each request, whatever the sender put there, is not in the code',
  'client-derived-value': 'who is meant to call this, and that they may choose the value, is not said in the code that was read',
  'flow-order': 'whether what it marks is something that money is owed for, and who may mark it by hand, was not settled',
  'input-bounds': 'the number is used as it was sent, and whether one out of range is refused later on, by the database for one, was not seen',
  'input-bounds/schema': 'which requests are read with this schema, and whether the number is held further on, was not settled',
  'mass-assignment': 'whether the row has a field that is not for the sender to set was not settled',
  csrf: 'the SameSite of the cookie that knows the user was not seen in the code, and a browser adds one that is Lax or Strict to no form of another site',
  'csrf/sent': 'whether what it changes matters to the user, and whether a script of another site gets past the CORS settings, was not settled',
  'csrf/opened': 'whether what it writes is something the user would mind is not said in the code',
  'cookie-flags': 'its own options were read to their end, and only something that rewrites the cookie on its way out could still add what is missing',
  'cookie-flags/other': 'by its name it holds no sign-in, and what another site would gain by having it sent along is not said in the code',
  'cors-origin': 'whether its users are known by a cookie that another site can have sent along was not settled here',
  // No proxy writes over what stands in a body or an address.
  'limiter-spoofable-key/field': 'whether the rest of the route gives a made-up value anything, and whether another limit counts by the address, was not followed',
};
export const isPlain = (why) => Object.values(PLAIN).includes(why);
