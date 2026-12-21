// Run by hand: lists the stored handles the current rule would refuse.
import { store } from '../src/store.js';

const HANDLE = /^(?:[a-z0-9]+-?)*$/;
for (const profile of await store.allProfiles()) if (!HANDLE.test(profile.handle)) console.log(profile.handle);
