// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// https://astro.build/config
export default defineConfig({
	integrations: [
		starlight({
			title: 'Laconic API',
			description: 'Call Laconic with your LCN API key. One endpoint: Ping returns Pong.',
			customCss: ['./src/styles/custom.css'],
			sidebar: [
				{ label: 'Overview', slug: '' },
				{ label: 'Ping', slug: 'ping' },
			],
		}),
	],
});
