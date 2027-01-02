// For node --import: a fixture's server answers on ::1 as well, at the same port. In a copy limiter-spoofable-key is asked
// again from the machine's other address, and ::1 stands for that one, so that the fixture is never open to the network.
import { createServer, Server } from 'node:http';

const { listen } = Server.prototype;
Server.prototype.listen = function (port, host, done) {
  if (host !== '127.0.0.1') return listen.call(this, port, host, done);
  return listen.call(this, port, host, () => {
    const beside = createServer((...both) => this.emit('request', ...both));
    beside.once('error', (e) => { console.error(`second-door: ${e.message}`); process.exit(1); });
    listen.call(beside, this.address().port, '::1', () => done?.());
  });
};
