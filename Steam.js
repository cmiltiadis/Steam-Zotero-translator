{
	"translatorID": "2d950ca4-583a-46e0-9e96-734914a94ccd",
	"label": "Steam",
	"creator": "Constantinos Miltiadis",
	"target": "^https://store\\.steampowered\\.com/(app/|publisher/|developer/|search/?(?:[?#]|$))",
	"minVersion": "5.0",
	"maxVersion": "",
	"priority": 100,
	"inRepository": true,
	"translatorType": 4,
	"browserSupport": "gcsibv",
	"lastUpdated": "2026-12-04 14:57:25"
}

/*
	***** BEGIN LICENSE BLOCK *****

	Copyright © 2023-2026 Constantinos Miltiadis

	This file is part of Zotero.

	Zotero is free software: you can redistribute it and/or modify
	it under the terms of the GNU Affero General Public License as published by
	the Free Software Foundation, either version 3 of the License, or
	(at your option) any later version.

	Zotero is distributed in the hope that it will be useful,
	but WITHOUT ANY WARRANTY; without even the implied warranty of
	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
	GNU Affero General Public License for more details.

	You should have received a copy of the GNU Affero General Public License
	along with Zotero. If not, see <http://www.gnu.org/licenses/>.

	***** END LICENSE BLOCK *****
*/

/*
	Documentation: https://github.com/cmiltiadis/Steam-Zotero-translator
	- Store pages without a developer (e.g. hardware such as the Valve Index) are not
	  detected as items, and are skipped when picked from a list.
	- Soundtracks and films are saved as software ('computerProgram'), as Steam does not
	  mark them clearly. Their metadata (composer, director, etc.) is not available.
	- Age-gated games can only be saved after passing Steam's age check in the browser.
*/

const PLATFORMS = { win: 'Windows', mac: 'macOS', linux: 'SteamOS + Linux' };

function detectWeb(doc, url) {
	if (/\/app\/\d+/.test(url)) {
		// Only items with a developer are games/software (excludes hardware)
		return doc.querySelector('#developers_list') ? 'computerProgram' : false;
	}
	if (getSearchResults(doc, true)) {
		return 'multiple';
	}
	if (isCreatorPage(url)) {
		// Publisher/developer pages render their game lists after the page has loaded
		Z.monitorDOMChanges(doc.querySelector('#responsive_page_template_content') || doc.body);
	}
	return false;
}

function isCreatorPage(url) {
	return /\/(publisher|developer)\//.test(url);
}

// Store URL of an app without tracking parameters (e.g. ?snr=...)
function cleanAppURL(url) {
	// Links may lack the trailing slash or the name, e.g. /app/519860/DUSK?snr=...
	let match = url.match(/^https?:\/\/store\.steampowered\.com\/app\/(\d+)(?:\/([^/?#]+))?/);
	if (!match) return null;
	return 'https://store.steampowered.com/app/' + match[1] + '/' + (match[2] ? match[2] + '/' : '');
}

function getSearchResults(doc, checkOnly) {
	// Search results
	if (!isCreatorPage(doc.location.href)) {
		let items = {};
		let found = false;
		for (let row of doc.querySelectorAll('a.search_result_row[href*="/app/"]')) {
			let href = cleanAppURL(row.href);
			let title = ZU.trimInternal(text(row, 'span.title'));
			if (!href || !title || items[href]) continue;
			if (checkOnly) return true;
			found = true;
			items[href] = title;
		}
		return found ? items : false;
	}

	// Publisher/developer pages: game links, titled by the cover image's alt text, else by the link text.
	// Only the games already rendered (about the first screen) are offered; more load on scrolling.
	let container = doc.querySelector('#responsive_page_template_content') || doc;
	let games = new Map(); // app ID -> { href, title, fromImage }
	for (let link of container.querySelectorAll('a[href*="/app/"]')) {
		let href = cleanAppURL(link.href);
		if (!href) continue;
		// The same game is linked several times, with and without its name (/app/546560/HalfLife_Alyx/)
		let appID = href.match(/\/app\/(\d+)/)[1];
		let game = games.get(appID);
		if (game && game.fromImage) continue;
		let imageTitle = ZU.trimInternal(attr(link, 'img[alt]', 'alt'));
		let linkText = ZU.trimInternal(link.textContent);
		// Skip link text that is a price ("9,69€", "Free To Play") or a review summary ("Very Positive(1 197 English Reviews)")
		let notTitle = !/\p{L}/u.test(linkText) || /^free\b/i.test(linkText) || /\(\s*\d[\d\s.,]*\p{L}/u.test(linkText);
		if (imageTitle) {
			games.set(appID, { href: (game && game.href) || href, title: imageTitle, fromImage: true });
		}
		else if (!game && linkText && !notTitle) {
			games.set(appID, { href, title: linkText, fromImage: false });
		}
	}
	if (!games.size) return false;
	if (checkOnly) return true;
	let items = {};
	for (let game of games.values()) {
		items[game.href] = game.title;
	}
	return items;
}

async function doWeb(doc, url) {
	if (detectWeb(doc, url) == 'multiple') {
		let items = await Zotero.selectItems(getSearchResults(doc, false));
		if (!items) return;
		for (let itemURL of Object.keys(items)) {
			await scrape(await requestDocument(itemURL), itemURL);
		}
	}
	else {
		await scrape(doc, url);
	}
}

// Remove trademark signs (e.g. "Rise of the Tomb Raider™") and extra whitespace
function cleanName(name) {
	return ZU.trimInternal((name || '').replace(/[™®©]/g, ''));
}

async function scrape(doc, url = doc.location.href) {
	let developers = doc.querySelectorAll('#developers_list a');
	if (!developers.length) {
		Zotero.debug('Not a game (no developer listed), skipping: ' + url);
		return;
	}
	let item = new Zotero.Item('computerProgram');
	item.title = cleanName(text(doc, '#appHubAppName') || attr(doc, 'meta[property="og:title"]', 'content'));

	for (let developer of developers) {
		item.creators.push({
			lastName: cleanName(developer.textContent),
			creatorType: 'programmer',
			fieldMode: 1
		});
	}

	// Publisher row: the row in the summary box that is not the developer row
	let publisherRow = Array.from(doc.querySelectorAll('.glance_ctn_responsive_left > .dev_row'))
		.find(row => !row.querySelector('#developers_list'));
	if (publisherRow) {
		item.company = Array.from(publisherRow.querySelectorAll('a'))
			.map(a => cleanName(a.textContent))
			.join(', ');
	}

	// Franchise (series), when Steam lists one, e.g. Half-Life for Half-Life: Alyx.
	// Its link goes to /franchise/..., to a search (?franchise=...), or for some games
	// (e.g. DOOM Eternal) to a /curator/ page in the row after the developer and publisher rows.
	let franchise = doc.querySelector('#genresAndManufacturer .dev_row a[href*="/franchise/"], #genresAndManufacturer .dev_row a[href*="franchise="]');
	let detailRows = doc.querySelectorAll('#genresAndManufacturer .dev_row');
	if (!franchise && detailRows.length >= 3) {
		franchise = detailRows[detailRows.length - 1].querySelector('a[href*="/curator/"]');
	}
	if (franchise) item.seriesTitle = cleanName(franchise.textContent);

	// "3 Sep, 2020" -> 2020-09-03. Unreleased games ("Coming soon", "To be announced")
	// get no date and are marked as forthcoming in Extra, which citation styles use
	let date = text(doc, '.release_date .date');
	item.date = ZU.strToISO(date) || '';
	let unreleased = date && !item.date;

	item.abstractNote = text(doc, '.game_description_snippet');

	// Platforms: system requirement tabs, else the single requirements block, else Windows
	let platforms = Array.from(doc.querySelectorAll('.sysreq_tab'))
		.map(tab => ZU.trimInternal(tab.textContent));
	if (!platforms.length) {
		platforms = Array.from(doc.querySelectorAll('.game_area_sys_req[data-os]'))
			.map(block => PLATFORMS[block.dataset.os] || block.dataset.os);
	}
	item.system = platforms.join(', ') || 'Windows';

	// User-defined tags
	for (let tag of doc.querySelectorAll('a.app_tag')) {
		item.tags.push(ZU.trimInternal(tag.textContent));
	}

	item.url = attr(doc, 'link[rel="canonical"]', 'href') || cleanAppURL(url) || url;
	let appID = item.url.match(/\/app\/(\d+)/);
	let extra = [];
	if (appID) extra.push('Steam App ID: ' + appID[1]);
	if (unreleased) extra.push('Status: forthcoming');
	item.extra = extra.join('\n');
	item.libraryCatalog = 'Steam';
	item.complete();
}

/** BEGIN TEST CASES **/
var testCases = [
	{
		"type": "web",
		"url": "https://store.steampowered.com/app/1229490/ULTRAKILL/",
		"items": [
			{
				"itemType": "computerProgram",
				"title": "ULTRAKILL",
				"creators": [
					{
						"lastName": "Arsi \"Hakita\" Patala",
						"creatorType": "programmer",
						"fieldMode": 1
					}
				],
				"date": "2020-09-03",
				"abstractNote": "ULTRAKILL is a fast-paced ultra-violent retro FPS that combines the skill-based style scoring of character action games with the unadulterated carnage inspired by the best shooters of the '90s. Rip apart your foes with varied destructive weaponry and shower in their blood to regain your health.",
				"company": "New Blood Interactive",
				"extra": "Steam App ID: 1229490",
				"libraryCatalog": "Steam",
				"system": "Windows",
				"url": "https://store.steampowered.com/app/1229490/ULTRAKILL/",
				"attachments": [],
				"tags": [
					{
						"tag": "Action"
					},
					{
						"tag": "Arena Shooter"
					},
					{
						"tag": "Boomer Shooter"
					},
					{
						"tag": "Character Action Game"
					},
					{
						"tag": "Colorful"
					},
					{
						"tag": "Dating Sim"
					},
					{
						"tag": "Difficult"
					},
					{
						"tag": "Early Access"
					},
					{
						"tag": "FPS"
					},
					{
						"tag": "Fast-Paced"
					},
					{
						"tag": "First-Person"
					},
					{
						"tag": "Gore"
					},
					{
						"tag": "Great Soundtrack"
					},
					{
						"tag": "Old School"
					},
					{
						"tag": "Retro"
					},
					{
						"tag": "Robots"
					},
					{
						"tag": "Score Attack"
					},
					{
						"tag": "Shooter"
					},
					{
						"tag": "Singleplayer"
					},
					{
						"tag": "Spectacle fighter"
					}
				],
				"notes": [],
				"seeAlso": []
			}
		]
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/app/1068500/Multiverse_Designer/",
		"items": [
			{
				"itemType": "computerProgram",
				"title": "Multiverse Designer",
				"creators": [
					{
						"lastName": "Toopan Games",
						"creatorType": "programmer",
						"fieldMode": 1
					}
				],
				"date": "2025-11-05",
				"abstractNote": "Multiverse Designer is a 3D virtual tabletop and map creator, a unique toolbox for storytellers. Create any kind of scene, environment, character or cutscenes you can imagine, for any setting from fantasy to sci-fi, horror, cyberpunk..., in the most immersive RPG experience you've ever played!",
				"company": "Toopan Games",
				"extra": "Steam App ID: 1068500",
				"libraryCatalog": "Steam",
				"system": "Windows",
				"url": "https://store.steampowered.com/app/1068500/Multiverse_Designer/",
				"attachments": [],
				"tags": [
					{
						"tag": "3D"
					},
					{
						"tag": "Board Game"
					},
					{
						"tag": "CRPG"
					},
					{
						"tag": "Character Customization"
					},
					{
						"tag": "Cyberpunk"
					},
					{
						"tag": "Dragons"
					},
					{
						"tag": "Early Access"
					},
					{
						"tag": "Fantasy"
					},
					{
						"tag": "First-Person"
					},
					{
						"tag": "Level Editor"
					},
					{
						"tag": "Magic"
					},
					{
						"tag": "Multiplayer"
					},
					{
						"tag": "Mystery Dungeon"
					},
					{
						"tag": "Online Co-Op"
					},
					{
						"tag": "RPG"
					},
					{
						"tag": "Software"
					},
					{
						"tag": "Tabletop"
					},
					{
						"tag": "Tactical RPG"
					},
					{
						"tag": "Top-Down"
					},
					{
						"tag": "Utilities"
					}
				],
				"notes": [],
				"seeAlso": []
			}
		]
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/app/730/CounterStrike_2/",
		"items": [
			{
				"itemType": "computerProgram",
				"title": "Counter-Strike 2",
				"creators": [
					{
						"lastName": "Valve",
						"creatorType": "programmer",
						"fieldMode": 1
					}
				],
				"date": "2012-08-21",
				"abstractNote": "For over two decades, Counter-Strike has offered an elite competitive experience, one shaped by millions of players from across the globe. And now the next chapter in the CS story is about to begin. This is Counter-Strike 2.",
				"company": "Valve",
				"extra": "Steam App ID: 730",
				"libraryCatalog": "Steam",
				"system": "Windows, SteamOS + Linux",
				"url": "https://store.steampowered.com/app/730/CounterStrike_2/",
				"attachments": [],
				"tags": [
					{
						"tag": "Action"
					},
					{
						"tag": "Co-op"
					},
					{
						"tag": "Competitive"
					},
					{
						"tag": "Difficult"
					},
					{
						"tag": "FPS"
					},
					{
						"tag": "Fast-Paced"
					},
					{
						"tag": "First-Person"
					},
					{
						"tag": "Military"
					},
					{
						"tag": "Moddable"
					},
					{
						"tag": "Multiplayer"
					},
					{
						"tag": "Online Co-Op"
					},
					{
						"tag": "PvP"
					},
					{
						"tag": "Realistic"
					},
					{
						"tag": "Shooter"
					},
					{
						"tag": "Strategy"
					},
					{
						"tag": "Tactical"
					},
					{
						"tag": "Team-Based"
					},
					{
						"tag": "Trading"
					},
					{
						"tag": "War"
					},
					{
						"tag": "eSports"
					}
				],
				"notes": [],
				"seeAlso": []
			}
		]
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/publisher/NewBlood",
		"detectedItemType": "multiple",
		"items": "multiple"
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/developer/davidszymanski",
		"detectedItemType": "multiple",
		"items": "multiple"
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/search/?term=ultrakill",
		"items": "multiple"
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/search?term=puzzle",
		"items": "multiple"
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/app/546560/HalfLife_Alyx/",
		"items": [
			{
				"itemType": "computerProgram",
				"title": "Half-Life: Alyx",
				"creators": [
					{
						"lastName": "Valve",
						"creatorType": "programmer",
						"fieldMode": 1
					}
				],
				"date": "2020-03-23",
				"abstractNote": "Half-Life: Alyx is Valve’s VR return to the Half-Life series. It’s the story of an impossible fight against a vicious alien race known as the Combine, set between the events of Half-Life and Half-Life 2. Playing as Alyx Vance, you are humanity’s only chance for survival.",
				"company": "Valve",
				"extra": "Steam App ID: 546560",
				"libraryCatalog": "Steam",
				"seriesTitle": "Half-Life",
				"shortTitle": "Half-Life",
				"system": "Windows",
				"url": "https://store.steampowered.com/app/546560/HalfLife_Alyx/",
				"attachments": [],
				"tags": [
					{
						"tag": "Action"
					},
					{
						"tag": "Adventure"
					},
					{
						"tag": "Aliens"
					},
					{
						"tag": "Atmospheric"
					},
					{
						"tag": "Beautiful"
					},
					{
						"tag": "FPS"
					},
					{
						"tag": "Female Protagonist"
					},
					{
						"tag": "First-Person"
					},
					{
						"tag": "Futuristic"
					},
					{
						"tag": "Gore"
					},
					{
						"tag": "Great Soundtrack"
					},
					{
						"tag": "Horror"
					},
					{
						"tag": "Memes"
					},
					{
						"tag": "Psychological Horror"
					},
					{
						"tag": "Sci-fi"
					},
					{
						"tag": "Shooter"
					},
					{
						"tag": "Singleplayer"
					},
					{
						"tag": "Story Rich"
					},
					{
						"tag": "VR"
					},
					{
						"tag": "Zombies"
					}
				],
				"notes": [],
				"seeAlso": []
			}
		]
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/app/782330/DOOM_Eternal/",
		"items": [
			{
				"itemType": "computerProgram",
				"title": "DOOM Eternal",
				"creators": [
					{
						"lastName": "id Software",
						"creatorType": "programmer",
						"fieldMode": 1
					}
				],
				"date": "2020-03-20",
				"abstractNote": "Hell’s armies have invaded Earth. Become the Slayer in an epic single-player campaign to conquer demons across dimensions and stop the final destruction of humanity. The only thing they fear... is you.",
				"company": "Bethesda Softworks",
				"extra": "Steam App ID: 782330",
				"libraryCatalog": "Steam",
				"seriesTitle": "DOOM",
				"system": "Windows",
				"url": "https://store.steampowered.com/app/782330/DOOM_Eternal/",
				"attachments": [],
				"tags": [
					{
						"tag": "Action"
					},
					{
						"tag": "Adventure"
					},
					{
						"tag": "Atmospheric"
					},
					{
						"tag": "Boomer Shooter"
					},
					{
						"tag": "Cute"
					},
					{
						"tag": "Demons"
					},
					{
						"tag": "Difficult"
					},
					{
						"tag": "FPS"
					},
					{
						"tag": "Fast-Paced"
					},
					{
						"tag": "First-Person"
					},
					{
						"tag": "Gore"
					},
					{
						"tag": "Great Soundtrack"
					},
					{
						"tag": "Horror"
					},
					{
						"tag": "Multiplayer"
					},
					{
						"tag": "Post-apocalyptic"
					},
					{
						"tag": "Sci-fi"
					},
					{
						"tag": "Shooter"
					},
					{
						"tag": "Singleplayer"
					},
					{
						"tag": "Story Rich"
					},
					{
						"tag": "Violent"
					}
				],
				"notes": [],
				"seeAlso": []
			}
		]
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/app/391220/Rise_of_the_Tomb_Raider/",
		"items": [
			{
				"itemType": "computerProgram",
				"title": "Rise of the Tomb Raider",
				"creators": [
					{
						"lastName": "Crystal Dynamics",
						"creatorType": "programmer",
						"fieldMode": 1
					},
					{
						"lastName": "Eidos-Montréal",
						"creatorType": "programmer",
						"fieldMode": 1
					},
					{
						"lastName": "Feral Interactive (Mac)",
						"creatorType": "programmer",
						"fieldMode": 1
					},
					{
						"lastName": "Feral Interactive (Linux)",
						"creatorType": "programmer",
						"fieldMode": 1
					},
					{
						"lastName": "Nixxes",
						"creatorType": "programmer",
						"fieldMode": 1
					}
				],
				"date": "2016-02-09",
				"abstractNote": "Rise of the Tomb Raider: 20 Year Celebration includes the base game and Season Pass featuring all-new content. Explore Croft Manor in the new “Blood Ties” story, then defend it against a zombie invasion in “Lara’s Nightmare”.",
				"company": "Crystal Dynamics, Feral Interactive (Mac), Feral Interactive (Linux)",
				"extra": "Steam App ID: 391220",
				"libraryCatalog": "Steam",
				"seriesTitle": "Tomb Raider",
				"system": "Windows, macOS, SteamOS + Linux",
				"url": "https://store.steampowered.com/app/391220/Rise_of_the_Tomb_Raider/",
				"attachments": [],
				"tags": [
					{
						"tag": "Action"
					},
					{
						"tag": "Action-Adventure"
					},
					{
						"tag": "Adventure"
					},
					{
						"tag": "Atmospheric"
					},
					{
						"tag": "Exploration"
					},
					{
						"tag": "Female Protagonist"
					},
					{
						"tag": "Great Soundtrack"
					},
					{
						"tag": "Multiplayer"
					},
					{
						"tag": "Open World"
					},
					{
						"tag": "Parkour"
					},
					{
						"tag": "Puzzle"
					},
					{
						"tag": "RPG"
					},
					{
						"tag": "Shooter"
					},
					{
						"tag": "Singleplayer"
					},
					{
						"tag": "Stealth"
					},
					{
						"tag": "Story Rich"
					},
					{
						"tag": "Survival"
					},
					{
						"tag": "Third Person"
					},
					{
						"tag": "Third-Person Shooter"
					},
					{
						"tag": "VR"
					}
				],
				"notes": [],
				"seeAlso": []
			}
		]
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/app/1174180/Red_Dead_Redemption_2/",
		"items": [
			{
				"itemType": "computerProgram",
				"title": "Red Dead Redemption 2",
				"creators": [
					{
						"lastName": "Rockstar Games",
						"creatorType": "programmer",
						"fieldMode": 1
					}
				],
				"date": "2019-12-05",
				"abstractNote": "Arthur Morgan and the Van der Linde Gang are outlaws on the run. With federal agents and bounty hunters massing on their heels, the gang must rob, steal, and fight their way across the rugged heartland in order to survive.",
				"company": "Rockstar Games",
				"extra": "Steam App ID: 1174180",
				"libraryCatalog": "Steam",
				"seriesTitle": "Red Dead Redemption",
				"system": "Windows",
				"url": "https://store.steampowered.com/app/1174180/Red_Dead_Redemption_2/",
				"attachments": [],
				"tags": [
					{
						"tag": "Action"
					},
					{
						"tag": "Adventure"
					},
					{
						"tag": "Atmospheric"
					},
					{
						"tag": "Beautiful"
					},
					{
						"tag": "FPS"
					},
					{
						"tag": "First-Person"
					},
					{
						"tag": "Gore"
					},
					{
						"tag": "Great Soundtrack"
					},
					{
						"tag": "Horses"
					},
					{
						"tag": "Multiplayer"
					},
					{
						"tag": "Open World"
					},
					{
						"tag": "Realistic"
					},
					{
						"tag": "Sandbox"
					},
					{
						"tag": "Sexual Content"
					},
					{
						"tag": "Shooter"
					},
					{
						"tag": "Singleplayer"
					},
					{
						"tag": "Story Rich"
					},
					{
						"tag": "Third Person"
					},
					{
						"tag": "Third-Person Shooter"
					},
					{
						"tag": "Western"
					}
				],
				"notes": [],
				"seeAlso": []
			}
		]
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/app/353560/Plug_Play/",
		"items": [
			{
				"itemType": "computerProgram",
				"title": "Plug & Play",
				"creators": [
					{
						"lastName": "Mario von Rickenbach",
						"creatorType": "programmer",
						"fieldMode": 1
					},
					{
						"lastName": "Michael Frei",
						"creatorType": "programmer",
						"fieldMode": 1
					}
				],
				"date": "2015-03-05",
				"abstractNote": "Run, hit, switch, fall, love, plug, pull. And push.",
				"company": "Etter Studio",
				"extra": "Steam App ID: 353560",
				"libraryCatalog": "Steam",
				"seriesTitle": "Playables",
				"system": "Windows, macOS, SteamOS + Linux",
				"url": "https://store.steampowered.com/app/353560/Plug_Play/",
				"attachments": [],
				"tags": [
					{
						"tag": "2D"
					},
					{
						"tag": "Action"
					},
					{
						"tag": "Adventure"
					},
					{
						"tag": "Atmospheric"
					},
					{
						"tag": "Casual"
					},
					{
						"tag": "Funny"
					},
					{
						"tag": "Hand-drawn"
					},
					{
						"tag": "Horror"
					},
					{
						"tag": "Indie"
					},
					{
						"tag": "Memes"
					},
					{
						"tag": "Nudity"
					},
					{
						"tag": "Point & Click"
					},
					{
						"tag": "Psychological"
					},
					{
						"tag": "Psychological Horror"
					},
					{
						"tag": "Puzzle"
					},
					{
						"tag": "Sexual Content"
					},
					{
						"tag": "Short"
					},
					{
						"tag": "Singleplayer"
					},
					{
						"tag": "Story Rich"
					},
					{
						"tag": "Surreal"
					}
				],
				"notes": [],
				"seeAlso": []
			}
		]
	},
	{
		"type": "web",
		"url": "https://store.steampowered.com/app/466450/Bootleg_Systems/",
		"items": [
			{
				"itemType": "computerProgram",
				"title": "Bootleg Systems",
				"creators": [
					{
						"lastName": "Neonable",
						"creatorType": "programmer",
						"fieldMode": 1
					}
				],
				"abstractNote": "Bootleg Systems™ is a Cyberpunk First-Person Shooter and Puzzle Platformer. The game features a Single-Player Immersive Storyline, a Retro Sci-Fi Universe, and the Game-Changing Clone Gun™.",
				"company": "Neonable",
				"extra": "Steam App ID: 466450\nStatus: forthcoming",
				"libraryCatalog": "Steam",
				"system": "Windows, macOS, SteamOS + Linux",
				"url": "https://store.steampowered.com/app/466450/Bootleg_Systems/",
				"attachments": [],
				"tags": [
					{
						"tag": "Action"
					},
					{
						"tag": "Adventure"
					}
				],
				"notes": [],
				"seeAlso": []
			}
		]
	}
]
/** END TEST CASES **/
