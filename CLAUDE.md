# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a web-based Jeopardy game application built with vanilla JavaScript, HTML, CSS, and PHP. It allows users to host interactive Jeopardy games by uploading PDF (or pre-converted ZIP) game files or selecting from previously created games. The application manages team scoring, displays questions/answers as images, and handles special Jeopardy features like Daily Double and Final Jeopardy.

## Architecture

### Frontend (script.js)
- **State Management**: Single `gameState` object tracks 2-3 teams with names and scores
- **Dynamic Board Generation**: Game board is generated at runtime from game.json configuration
  - `generateBoard()` - Reads game.json and creates board with correct DD location
  - `generateLegacyBoard()` - Fallback for games without game.json (uses hardcoded pattern)
  - Board structure, point values, and click handlers are all created dynamically
  - Daily Double automatically placed in correct category/value based on config
- **Modal System**: Multiple overlapping modal workflows:
  - Main game modal (`modal01`) - regular questions with question/answer image pairs
  - Daily Double modal (`modalDD`) - shows DD splash, handles bids, and correct/incorrect responses
  - Final Jeopardy modal (`fjmodal`) - three-step progression (category → clue → answer)
  - Score editing modal (`changescore`) - manual score adjustments
  - Opening modal (`openingmodal`) - game setup and configuration
  - Upload modal (`uploadModal`) - new game creation with DD location selector
- **Client-side PDF conversion**: `convertPdfToZip()` uses PDF.js (3.11.174) to render each PDF page at 300 DPI to a JPEG and JSZip to bundle them; `handleUploadFormSubmit()` runs this (with a progress bar) then POSTs the ZIP to `upload.php`. If the user selects a `.zip` directly, it is uploaded as-is. PDF.js and JSZip load from cdnjs in `index.html`.
- **Game picker** (`picker.js`): The "Resume Previous Game?" banner also shows the saved game's icon (`renderResumeThumb()`; hidden if that game no longer exists). Step 1 on the opening screen is a row of tiles (thumbnail of the first clue + title), newest first, scrolled with arrow buttons / swipe / arrow keys (4 tiles per page on desktop, 3 tablet, 2 phone). Clicking a tile selects it (`selectGame()`) and reveals Step 2. Thumbnails are `Games/{name}/thumb.jpg` (480px wide), generated in the browser from `0001.jpg` and saved via `manage_games.php`; `generateMissingThumbnails()` creates any that are missing once logged in (so new uploads, replaced slides, and older games fill in automatically). Replace Slides deletes the old thumbnail (it's rebuilt from the same cover slide). The cover defaults to the first clue (`0001.jpg`); `coverSlide` in `game.json` overrides it, and `customCover: true` marks an uploaded picture (Replace Slides keeps a custom picture's thumbnail, and choosing a slide cover clears the flag)
- **Upload icon** (`upload-cover.js`): on the Upload New Game screen, choosing a PDF/ZIP previews the icon (first clue by default). "Choose a different slide" opens a grid of all slides rendered from the file (PDF.js or JSZip); "Upload a picture" takes any image, centre-cropped to 16:9; "Use first clue" resets. `appendCoverToFormData()` (called by `handleUploadFormSubmit()`) adds the 480px thumbnail to the upload
- **Manage Games** (`manage.js`): "Manage Games" button on the opening modal opens `manageModal` with a card per game. Each card shows the game's thumbnail with an "Upload picture" button (any image, centre-cropped to 16:9 by `pictureToCoverCanvas()` in `picker.js`, shared with the upload screen) and, for custom pictures, a "Use first clue" button and a badge. View = mini board (click a square to see its question/answer slides, Daily Double in gold, Final Jeopardy slides), with a "Use as cover" button under every previewed slide (`setCover()`); Edit = rename, categories, Daily Double location; Delete = confirm then remove. Renames/deletes also update the saved "Resume Previous Game" state (`syncSavedGame()`). Replace Slides = upload a 53-page PDF (converted in the browser by `convertPdfToZip()`) or a ZIP to overwrite all slides while keeping the name, categories, and Daily Double
- **Image-based gameplay**: Questions and answers are JPEG images loaded from `./Games/{folderName}/` directories
- **Dynamic team support**: UI automatically adjusts for 2 or 3 teams by removing elements with `.remove` class

### Backend (PHP)
- **upload.php**: Also accepts an optional icon (`thumb` JPEG plus `cover_slide`, or `cover_custom=1` for an uploaded picture) and saves it as `thumb.jpg` with `coverSlide` / `customCover` in `game.json`. A bad icon is ignored. Receives a ZIP of 53 JPEGs (no server-side PDF/Imagick conversion), validates the count, extracts to `./Games/{name}/`, and generates `game.json` and `categories.txt`. Uses PHP `ZipArchive`.
- **convert_pdf.py**: Optional local PyMuPDF script that converts a 53-page PDF to an upload-ready ZIP (faster backup to the in-browser conversion)
- **save_categories.php**: Saves category names to `categories.txt` in game folders
- **subfolders.php**: Public JSON listing of games in `./Games/` (`name`, `created`, `thumbVersion`, `slidesVersion`, `coverSlide`), newest first. Feeds the game picker (new games are uploaded from Manage Games)
- **games_lib.php**: Shared helpers (including `thumbnail_upload_error()` / `store_game_thumbnail()` for icon uploads): `game_created()` (uses `created` in game.json, else the first slide's file date), `game_modified()` (newest of game.json / categories.txt / 0001.jpg; not the folder date, which moves when `thumb.jpg` is added), `game_thumb_version()`, `game_cover()`
- **authenticate.php**: Verifies the PIN against the bcrypt hash in `config.php` (git-ignored; copy `config.example.php` and set `pin_hash`), starts a session, and rate-limits guesses per IP (5 failures = 15 min lockout)
- **manage_games.php**: JSON API behind the login session for the Manage Games modal. `GET` lists games (categories, Daily Double, image count, `game.json` slides map); `POST {action:'update'}` renames and/or changes categories and Daily Double location (creating `game.json` for legacy games); `POST {action:'delete'}` removes a game folder. `POST` multipart `{action:'set_thumbnail', name, thumb, cover?, custom?}` saves the picker thumbnail (JPEG, ≤800px, ≤400KB); with `cover` (e.g. `0007.jpg`) it also records `coverSlide` in `game.json` (`0001.jpg` clears it); with `custom=1` it records `customCover: true` instead (the two are mutually exclusive, and each replaces the other); `POST` multipart `{action:'replace_slides', name, slides}` replaces all 53 slides from a ZIP (validated and staged first, rolled back on failure; stamps `slidesVersion` in `game.json`). Names are only ever matched against the real `Games/` directory listing, never used as paths
- **auth.php**: Shared helpers (`require_auth()`, session settings, lockout tracking). `upload.php`, `save_categories.php`, and `generate_game_configs.php` (browser access) all call `require_auth()` and return 401 without a valid login session (8 hours)

**`created`:** `game.json` stores `created` (a timestamp) so the picker can order games by when they were added; it isn't changed by edits or Replace Slides. Games without it fall back to the date of their `0001.jpg`.

**Slide cache-busting:** `game.json` may contain `slidesVersion` (a timestamp set by Replace Slides and by new uploads). `slideUrl()` in `script.js` (and `gameImageUrl()` in `manage.js`) append it as `?v=` so browsers don't show stale slides after a replace. Always build slide URLs through `slideUrl()`.

### File Structure Convention
Each game in `./Games/{gameName}/` contains:
- `0001.jpg` through `0053.jpg` - question/answer image pairs
- `game.json` - **Primary configuration file** (automatically generated)
- `categories.txt` - Legacy format, maintained for backward compatibility

#### game.json Structure
The primary game configuration file with complete metadata:
```json
{
  "version": "1.0",
  "name": "Game Name",
  "categories": ["Category 1", "Category 2", "Category 3", "Category 4", "Category 5"],
  "pointValues": [100, 200, 300, 400, 500],
  "dailyDouble": {
    "enabled": true,
    "category": 4,
    "pointValue": 400,
    "questionImage": "0037.jpg",
    "answerImage": "0038.jpg"
  },
  "finalJeopardy": {
    "enabled": true,
    "categoryImage": "0051.jpg",
    "clueImage": "0052.jpg",
    "answerImage": "0053.jpg"
  },
  "questions": {
    "cat1": {
      "100": {"question": "0001.jpg", "answer": "0002.jpg"},
      "200": {"question": "0003.jpg", "answer": "0004.jpg"}
      // ... etc for all point values
    }
    // ... etc for cat2-cat5
  }
}
```

#### Image Numbering Pattern (Legacy)
- Odd numbers (0001, 0003, etc.) = questions
- Even numbers (0002, 0004, etc.) = answers
- Images 0001-0010: Category 1 (100-500 points)
- Images 0011-0020: Category 2
- Images 0021-0030: Category 3
- Images 0031-0040: Category 4
- Images 0041-0050: Category 5
- Image 0037: Daily Double question (default location)
- Image 0038: Daily Double answer
- Images 0051-0053: Final Jeopardy (category, clue, answer)

### Key Functions and Their Purposes

**Game Initialization:**
- `loadSubfolders()` - Fetches available games via PHP
- `loadGameConfig()` - **Primary loader**: Loads game.json configuration file with all metadata
- `loadCategories()` - **Fallback loader**: Loads category names from categories.txt (legacy support)
- `preloadImages()` - Preloads all 53 images when game starts
- `startGame()` - Closes opening modal and initiates preloading

**Modal Management:**
- `openModal(value, pic, nextPic)` - Opens question modal with point value and image paths
- `showAnswer(event)` - Switches to answer image, reveals team buttons
- `showDDSplash()` - Displays Daily Double splash screen with team scores
- `showDDQuestion(teamIndex)` - Shows DD question after team/bid selection
- `DDAnswer(isCorrect)` - Applies bid to team score based on correctness
- `openFJModal()` → `showFJClue()` → `showFJAnswer()` → `points()` - Final Jeopardy sequence

**Scoring:**
- `addPoints(teamId, points)` - Adds points to specific team
- `updateTeamUI()` - Syncs all score displays with gameState
- `updateModalTeamNames()` - Updates team names in modal buttons

**Special Behaviors:**
- Clicking a `.point` div marks it with `.used` class to track answered questions
- Team 3 removal: If `#openingteam3` is empty on form submit, all `.remove` elements are deleted and `gameState.teams` is reduced to 2 teams
- Daily Double defaults to category 4, $400 (legacy games without game.json) but is configurable per game via game.json

## Development Notes

### Testing
There is no automated test suite. Manual testing involves:
1. Starting a game with the opening modal
2. Clicking through questions to verify image loading
3. Testing Daily Double functionality (hardcoded at specific location)
4. Testing Final Jeopardy progression
5. Verifying score tracking for 2 and 3 team configurations

### Running the Application
This requires a PHP-enabled web server with the `zip` extension (`ZipArchive`). ImageMagick is no longer needed. The project is typically served from XAMPP's `htdocs`.
```bash
php -S localhost:8000
```
Then navigate to `http://localhost:8000/index.html`

### Creating New Games
1. Use the provided Google Slides template (link in upload modal)
2. Create exactly 53 slides following the image numbering convention
3. Export as PDF
4. Open Manage Games (button on the opening screen) → Upload New Game:
   - Enter game name
   - Enter all 5 category names
   - **Select Daily Double location** (category and point value dropdowns)
   - Select the PDF file (or a ZIP made with `convert_pdf.py`)
5. In the browser (PDF only): `convertPdfToZip()` checks for exactly 53 pages, renders each to a 300 DPI JPEG (quality 0.90) named `0001.jpg`...`0053.jpg`, and zips them
6. The PHP backend (`extractZipToGame()`):
   - Rejects non-ZIP uploads and ZIPs that don't contain exactly 53 JPEGs
   - Extracts the images into `./Games/{name}/` (flattening any subfolder in the ZIP)
   - Generates game.json with custom DD location
   - Creates categories.txt for backward compatibility
7. On success the upload modal swaps the submit button for "Return to Main Screen" (`returnToOpening()`)

Alternative: run `python3 convert_pdf.py game.pdf` locally (requires PyMuPDF) and upload the resulting ZIP.

### Migrating Existing Games to game.json
For games created before the game.json system:
1. Run the migration utility: `php generate_game_configs.php`
2. Or access via browser: `http://localhost:8000/generate_game_configs.php`
3. The script will:
   - Scan all folders in `./Games/`
   - Read existing `categories.txt` files
   - Generate `game.json` for each game (skips if already exists)
   - Provide a summary report

### Important Constraints
- Uploads MUST contain exactly 53 pages/images (PDF page count checked client-side in `convertPdfToZip()`; JPEG count checked server-side in `extractZipToGame()`)
- Daily Double location is **fully configurable**:
  - Selected during PDF upload via dropdown in upload modal
  - Stored in game.json configuration file
  - Board is dynamically generated with DD in correct location
  - No manual HTML editing required
- Authentication PIN is stored only as a hash in `config.php` (not in git). `config.php` must be created on every server, or login fails with a "Server not configured" message. To change the PIN: `php -r 'echo password_hash("NEW-PIN", PASSWORD_DEFAULT);'` and paste into `config.php`
- `subfolders.php` and the `Games/` images are still publicly readable; only the write endpoints are protected
- Image resolution set to 300 DPI in `convertPdfToZip()` (`SCALE = 300 / 72`) and in `convert_pdf.py`
- Maximum folder name length: 50 characters (`sanitizeFolderName()` in `upload.php`)
- Game config system is **backward compatible**: Falls back to categories.txt and legacy board generation if game.json missing

### Common Issues
- If images don't load, verify the `selectedFolderName` variable is set correctly
- If Daily Double doesn't work:
  - Check that the images specified in game.json `dailyDouble` section exist
  - Default: 0037.jpg (question) and 0038.jpg (answer)
  - Verify game.json was loaded (check browser console for "Loaded game config" message)
- If categories don't appear, check that either game.json or categories.txt exists in the game folder
- If team 3 UI elements persist when only 2 teams are specified, ensure the team name input is completely empty (not just whitespace)
- Uploads fail with a PDF.js error if the PDF isn't 53 pages, or a server error if the ZIP doesn't contain 53 JPEGs; check the PHP `zip` extension is enabled and `post_max_size`/`upload_max_filesize` fit the ZIP (300 DPI JPEGs are large)
- PDF.js/JSZip load from cdnjs, so PDF upload needs internet access
- For debugging: Open browser console to see which config system is being used (game.json or categories.txt fallback)
