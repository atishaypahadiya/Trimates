// What a stored column says of a person, by its name and by the table it is
// in. A name is all there is to go by: the rows are not in the repository.

import { tableName } from './app/columns.js';

// userEmail, user_email and user-email are the same words.
const wordsOf = (s) => String(s ?? '').replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/[-\s]+/g, '_').toLowerCase();

const PASSWORD = /^(?:(?:user|admin|account|login|hashed|encrypted|password|pass|bcrypt)_)*(?:password|passwd|pwd|pass|passcode|senha|contrasena|clave|passwort|mot_de_passe)(?:_(?:hash|hashed|digest|salt|encrypted))?$|^(?:pw|pass|pwd)_?(?:hash|salt)$/;
const CREDENTIAL = /^(?:(?:password_)?reset|refresh|access|session|api|auth|verification|verify|two_factor|totp|mfa|otp|magic|recovery)_(?:\w+_)?(?:token|secret|key|code)s?$/;
const IDENTITY = /^(?:\w+_)?(?:ssn|cpf|curp|aadhaar|aadhar|nik|national_id|tax_id|passport(?:_(?:no|number))?|id_card(?:_number)?|driver_?s?_licen[sc]e(?:_number)?|dob|date_of_birth|birth_?date|birth_?day|data_nasc(?:imento)?|fecha_nacimiento|iban|bank_account(?:_number)?|salary|salario)$/;
const HEALTH = /^(?:\w+_)?(?:diagnos(?:is|e|es|tico)|prescriptions?|medical_history|medical_record|symptoms?|blood_(?:type|group)|allergies|medications?|prontuario)$/;
const CONTACT = /^(?:e_?mail|email_address|correo|phone|phone_?number|mobile|mobile_?number|cell_?phone|tel|telephone|telefone|telefono|celular|whatsapp|address|street|street_address|address_line_?1|line_?1|home_address|endereco|direccion)$/;
// A person named in the column itself: customer_email, clientAddress. A name
// alone is no secret: the buyer's stands under a review.
const THEIRS = /^(?:client|customer|buyer|patient|guest|student|employee|billing|shipping|recipient|parent|applicant|candidate|attendee|member|passenger|cliente|paciente|aluno|alumno|user|donor|bidder)_(?:e_?mail|email_address|phone|phone_?number|mobile|telefone|telefono|address|endereco|direccion|street)$/;
const PEOPLE = /(?:^|_)(?:user|account|customer|client|patient|member|employee|staff|student|lead|contact|subscriber|guest|order|booking|reservation|appointment|invoice|registration|applicant|application|candidate|participant|donor|donation|inquiry|enquiry|submission|waitlist|usuario|cliente|paciente|aluno|alumno|pedido|cita|consulta|empleado|funcionario|profile|person|parent|teacher|rsvp|address|shipping)$/;
const LOGIN = /^(?:user_?name|login|e_?mail|usuario|handle)$/;
const RANK = /^(?:role|roles|tipo|user_?type|is_?admin|is_?staff|permissions?|perfil|rol)$/;

const isPassword = (name) => PASSWORD.test(wordsOf(name));
// A table that keeps passwords is one of accounts, whatever its language.
export const keepsAccounts = (t) => [...t.cols.keys()].some(isPassword);
// People a site may show on purpose: its staff, its members, a profile.
const SHOWN = /(?:^|_)(?:profile|staff|employee|teacher|member|contact|person|funcionario|empleado)$/;
export const mayBeShown = (t) => !keepsAccounts(t) && SHOWN.test(tableName(wordsOf(t.name)));
export const holdsPeople = (t) => keepsAccounts(t) || PEOPLE.test(tableName(wordsOf(t.name)));

// 'password', 'credential', 'identity', 'health', 'contact', or null.
export function kindOf(t, name) {
  const w = wordsOf(name);
  if (PASSWORD.test(w)) return 'password';
  if (CREDENTIAL.test(w) && (holdsPeople(t) || /session|token/.test(tableName(wordsOf(t.name))))) return 'credential';
  if (HEALTH.test(w)) return 'health';
  if (IDENTITY.test(w)) return 'identity';
  if (THEIRS.test(w)) return 'contact';
  if (CONTACT.test(w) && holdsPeople(t)) return 'contact';
  return null;
}
// Whether a column says by itself that it holds somebody else's particulars.
export const ofSomeone = (name) => THEIRS.test(wordsOf(name));
export const isLogin = (t, name) => keepsAccounts(t) && LOGIN.test(wordsOf(name));
export const isRank = (t, name) => keepsAccounts(t) && RANK.test(wordsOf(name));
