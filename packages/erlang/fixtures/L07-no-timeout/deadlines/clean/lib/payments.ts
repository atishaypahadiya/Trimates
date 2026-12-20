import axios from 'axios';

export const payments = axios.create({
  baseURL: process.env.PAYMENTS_URL,
  timeout: 12_000,
});
