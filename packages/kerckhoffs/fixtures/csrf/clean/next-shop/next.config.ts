// Kerckhoffs fixture. Local only, never deployed, never installed.
import type { NextConfig } from 'next';

const config: NextConfig = {
  experimental: {
    serverActions: {
      allowedOrigins: [
        'shop-preview.example.com',
        'shop.example.co.uk',
        'pr-12.preview.example.com',
        'admin.example.com',
        'checkout.example.com',
      ],
    },
  },
};

export default config;
