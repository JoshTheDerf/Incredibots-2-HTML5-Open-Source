# AGENTS.md

Guidance for AI agents working in the incredibots repository. Covers what is **not** obvious from reading a single file.

## What this is

Incredibots is a browser-based physics simulation game rebuilt with modern web technologies. It uses **PixiJS v8** for rendering and TypeScript for the game logic.

## Commands

```bash
npm install
npm run dev              # Start development server
npm run build            # Build for production
npm run test             # Run tests
```

## Architecture & Tech Stack

- **Frontend**: TypeScript + PixiJS v8
- **Build**: Vite
- **Testing**: Vitest
- **Graphics**: PixiJS v8 with WebGL/WebGPU support
- **Physics**: Custom physics engine for 2D simulation

## Key Skills

This project has specialized PixiJS skills available in `.agents/skills/`:
- `pixiejs` - Main PixiJS skill with sub-skills for different aspects
- Skills are automatically loaded when working with PixiJS-related code

## Project Structure

- `src/` - Main source code
- `test/` - Test files
- `dist/` - Built output
- `docs/` - Documentation
- `scripts/` - Build and utility scripts
- `resource/` - Game assets and resources

## Important Notes

- Uses TypeScript with ESM modules
- PixiJS v8 specific - use pixiejs skills for any rendering/graphics work
- Game physics simulation is custom-built for this project
- Build process creates both main game and worker variants

## Gotchas

- Always use pixejs skills when working with rendering code
- Physics simulation uses custom coordinate system
- Game state management is centralized - don't bypass state managers
- Asset loading uses PixiJS Assets system - check existing patterns before adding new assets