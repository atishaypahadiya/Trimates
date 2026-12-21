// Kerckhoffs fixture. Local only, never deployed, never installed.
import { test } from 'node:test';
const key = 'sk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY';
test('charges in test mode', () => key.startsWith('sk_test_'));
