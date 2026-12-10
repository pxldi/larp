# Colour schemes

`schemes.mts` maps each scheme's published palette onto LARP's tokens, the terminal and code highlighting.
Only colour values are taken from these projects, no logos or other assets. The palette values come from
the files listed here (fetched December 2026). LARP derives the rest: borders, hover shades and the office sky
are mixed from them, and values that failed the contrast check were changed (see Contrast below).

| Scheme | Variants | Palette and syntax | Terminal port | Licence |
| --- | --- | --- | --- | --- |
| Dracula | Alucard (light), Dracula (dark) | https://draculatheme.com/spec | github.com/dracula/alacritty (`dracula.toml`), github.com/dracula/putty (`alucard.reg`) | MIT |
| Darcula | dark | github.com/JetBrains/intellij-community: `platform/platform-resources/src/DefaultColorSchemesManager.xml` (Darcula scheme), `themes/darcula.theme.json` | the console colours in the same scheme (`CONSOLE_*_OUTPUT`) | Apache-2.0 |
| Catppuccin | Latte, Mocha | github.com/catppuccin/palette (`palette.json`, v1.8.0), style guide in github.com/catppuccin/catppuccin | github.com/catppuccin/alacritty | MIT |
| Tokyo Night | Day, Night | github.com/folke/tokyonight.nvim (`extras/lua/tokyonight_{day,night}.lua`, treesitter groups) | `extras/kitty/tokyonight_{day,night}.conf` | Apache-2.0 |
| Rosé Pine | Dawn, Main | github.com/rose-pine/palette, github.com/rose-pine/neovim | github.com/rose-pine/alacritty | MIT |
| Gruvbox | light, dark (medium) | github.com/morhetz/gruvbox (`colors/gruvbox.vim`) | github.com/morhetz/gruvbox-contrib (`xresources/`), light black from `gruvbox.vim` | MIT (README: MIT/X11); gruvbox-contrib carries no licence |
| Solarized | light, dark | https://ethanschoonover.com/solarized/, github.com/altercation/vim-colors-solarized | the 16-colour table on ethanschoonover.com | MIT |
| Everforest | light, dark (medium) | github.com/sainnhe/everforest (`autoload/everforest.vim`, `palette.md`) | the `:terminal` colours `colors/everforest.vim` sets (no separate port) | MIT |
| Kanagawa | Lotus, Wave | github.com/rebelot/kanagawa.nvim (`lua/kanagawa/colors.lua`, `themes.lua`) | `extras/kitty/kanagawa{,_light}.conf` | MIT |
| Nord | dark | github.com/nordtheme/nord (`src/nord.css`), github.com/nordtheme/vim | github.com/nordtheme/alacritty | MIT |
| One Dark | dark | github.com/atom/atom (`packages/one-dark-syntax`, `one-dark-ui`); hex values as in github.com/joshdick/onedark.vim | github.com/joshdick/onedark.vim (`term/One Dark.alacritty`), a third-party port | MIT |

## How a palette maps onto LARP

- `--bg` is the window (sidebar), `--surface` the panes and cards, `--surface-2` fields and code. Where a scheme
  has no shade below its editor background (Solarized, Nord), `--bg` is that background a little darker. Darcula
  keeps the IDE's lighter tool-window grey around the darker editor.
- `--accent` is the scheme's signature colour: Dracula purple, Darcula keyword orange, Catppuccin Mauve, Tokyo
  Night blue, Rosé Pine Rose (Love in Dawn), Gruvbox orange, Solarized blue, Everforest green, Kanagawa
  crystalBlue / lotusBlue4, Nord nord8, One Dark's syntax accent.
- `--accent-soft`, `--ring` and `--glow` come from `--accent` in styles.css, at LARP's own strengths.
- The terminal takes the port's 16 ANSI colours, foreground, cursor and selection. The terminal background is
  `--surface`, which equals the port's background in every scheme but Rosé Pine (Surface instead of Base).
  Catppuccin's selection is Overlay 2 at 30 %, as its style guide asks. The Alacritty port pairs an opaque
  Rosewater selection with its own selection text colour, which LARP's terminal does not set.
- Dracula and Alucard have a single foreground, so `--text-2` is mixed between Foreground and Comment.
- Code highlighting (chat, the reader and vault notes) takes the scheme's keyword, string, number, function, type and
  constant colours.

## Contrast

`test/schemes.test.mts` checks every variant: `--text` and `--text-2` at 4.5:1 or more on `--bg`, `--surface`,
`--surface-2` and `--surface-hover`; `--muted`, `--accent` and the status text colours at 3:1; the text on an
accent fill at 3:1. A palette value that failed was replaced by a neighbour from the same palette, or mixed a few
per cent towards black (light) or white (dark) until it passed. `schemes.mts` notes each one at its value. Code
colours are the schemes' own and are not adjusted; several light schemes have string or type colours under 3:1,
as LARP's own light palette does.
