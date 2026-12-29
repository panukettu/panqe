// @hutch cli=0.31.0 cottontail=0.7.3
export default {
  scripts: {
    install: ["hutch", "install", "--frozen-lockfile"],
    start: ["hutch", "electrobun", "dev"],
    dev: ["hutch", "electrobun", "dev", "--watch"],
    // Not "build": `hutch build` is hutch's own bun-build pass-through and can't be overridden.
    // Let Electrobun sign after it writes the final version.json. Default to ad hoc.
    release: [
      "sh",
      "-c",
      'ELECTROBUN_DEVELOPER_ID="${ELECTROBUN_DEVELOPER_ID:--}" exec hutch electrobun build --env=stable "$@"',
      "release",
    ],
    lint: ["hutch", "pm", "exec", "oxlint", ".", "--fix"],
    fmt: ["hutch", "pm", "exec", "oxfmt", "."],
    "fmt:check": ["hutch", "pm", "exec", "oxfmt", "--check", "."],
  },
  electrobun: {
    version: "2.0.8",
  },
};
