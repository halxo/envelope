# Cartoony Stylized — Materials & Color Palette

## Color Architecture
- **High Saturation, Clean Value Grouping**: Never use pure `#000000` black or muddy desaturated grays; shift shadows toward cool purple/blue (`#3C3559`) and highlights toward warm cream/yellow (`#FFF2C6`).
- **Core Swatches**:
  - **Storybook Wood**: Warm Honey `#C97A3E`, Deep Plank `#7F4423`
  - **Plaster / Cream Walls**: Warm Cream `#F8EBD4`, Shadow `#DCC4A4`
  - **Candy / Roof Accents**: Coral Red `#F24C5C`, Sky Blue `#3AA8FF`, Emerald `#3BD16F`, Sunny Gold `#FFD13B`
  - **Cartoon Metal**: Chunky Iron `#5C677D`, Polished Gold `#FFBE2E`

## PBR Settings (Export-Safe)
- **Soft Toy / Painted Surfaces**: `Roughness = 0.50–0.70`, `Metallic = 0.0`, subtle warm color variation across sub-parts (e.g., alternating slightly lighter/darker roof shingles or wood planks!).
- **Glossy Candy / Enamel / Gems**: `Roughness = 0.18–0.30`, `Metallic = 0.0–0.15`.
- **Stylized Gold / Brass**: `Roughness = 0.22–0.35`, `Metallic = 0.85–0.95`.
- **Texture Rule**: Use clean vertex/material color blocks or simple baked hand-painted gradient textures (`512×512` or `1024×1024` PNG) — NEVER apply photorealistic grime, noisy rust photos, or concrete scans.
