# Contributing

Thanks for your interest in `geometry-wars`!

This is a personal project I build for myself. It scratches my own itches, follows my own opinions, and ships on my own timeline — which is to say, whenever I feel like it.

## Filing Issues

Absolutely feel free to open an issue. I might fix it. I might read it and think "hm, interesting" and then close the tab. I might not see it for six months. There is no SLA. There is no support contract. There is only me, a cup of coffee, and whatever I feel like working on that evening.

That said, a good bug report with a clear reproduction is genuinely appreciated and dramatically increases the odds that something actually happens. Say which browser, GPU and OS you were on; with WebGPU that is often the whole story. Include the mode, and the controller if you were using one.

## Pull Requests

PRs are welcome in the same way that unsolicited advice is welcome: with cautious optimism and no guarantees.

If you want to fix a bug or add something, go for it. Just know that I may:

- Merge it immediately because it's exactly what I wanted
- Leave it open for an indeterminate amount of time while I think about it
- Close it because it conflicts with a direction I haven't documented anywhere
- Rewrite it completely and then merge it while feeling only slightly guilty

To maximize your chances of success:

1. **Open an issue first** for anything non-trivial. A quick "hey, I want to add X" saves everyone time.
2. **Keep it focused.** One thing per PR. A PR that fixes a bug AND retunes every enemy AND adds a new feature is a PR that sits open forever.
3. **Match the existing style.** TypeScript, npm, and every visual is an SDF in WGSL. No rasterized meshes.
4. **Check the engine first.** Anything a second game would also need belongs in [ygg-engine](https://github.com/mozabes/ygg-engine), not here. Games use its built `dist/`, so run `npm run build` there after changing it.
5. **Tuning lives in `src/config.ts`.** Say how a balance change feels to play, not just what number moved.
6. **Run the checks.**

   ```bash
   npm run typecheck
   npm run build
   ```

## Expectations

None. Genuinely. This is not a community project. There is no milestone, no Discord, no office hours. It's a game I made because I wanted one.

If it's useful to you, wonderful. If you improve it and I merge your contribution, even better. If I never respond to your issue — nothing personal, I promise.

Good luck out there.
