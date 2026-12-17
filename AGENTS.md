This branch runs OpenCode Web inside browser Wasmer.

- Follow SPEC.md and preserve package progress and the full-window upstream UI.
- Run agent commands in the guest. Keep per-login /home separate from /workspace.
- Keep local configuration and secrets out of the image.
- Use kubernetes/deploy.yaml for deployment. Operators configure WISP.
