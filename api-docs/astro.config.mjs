// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// https://astro.build/config
export default defineConfig({
	integrations: [
		starlight({
			title: 'V Ai API',
			description: 'Call V Ai with your LCN API key. One endpoint: Ping returns Pong.',
			customCss: ['./src/styles/custom.css'],
			sidebar: [
				{ label: 'Overview', slug: '' },
				{ label: 'Ping', slug: 'ping' },
			],
		}),
	],
});
