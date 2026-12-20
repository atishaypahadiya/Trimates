// Kerckhoffs fixture. Local only, never deployed, never installed.
import type { NextConfig } from 'next';

const config: NextConfig = {
  experimental: {
    serverActions: {
      allowedOrigins: [
        '*.vercel.app',
        '**.co.uk',
        '**.preview.example.com',
        '*',
        '**',
      ],
    },
  },
};

export default config;
