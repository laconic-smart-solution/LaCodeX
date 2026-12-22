// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// https://astro.build/config
export default defineConfig({
	integrations: [
		starlight({
			title: {
				en: 'Installation Guide',
				'zh-CN': '安装指南',
				'zh-TW': '安裝指南',
			},
			description: 'Install Laconic AI Workspace on Windows and Mac.',
			customCss: ['./src/styles/custom.css'],
			defaultLocale: 'root',
			locales: {
				root: { label: 'English', lang: 'en' },
				zh: { label: '简体中文', lang: 'zh-CN' },
				'zh-tw': { label: '繁體中文', lang: 'zh-TW' },
			},
			sidebar: [
				{
					label: 'Overview',
					translations: { 'zh-CN': '概览', 'zh-TW': '概覽' },
					link: '/',
				},
				{
					label: 'Windows',
					link: '/windows/',
				},
				{
					label: 'Mac',
					link: '/mac/',
				},
			],
		}),
	],
});
