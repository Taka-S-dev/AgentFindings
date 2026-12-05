#!/usr/bin/env node
import { main } from '../src/cli.mjs';

main(process.argv.slice(2)).then(
  (code) => {
    if (code) process.exitCode = code;
  },
  (e) => {
    process.stderr.write(`agentfindings: ${e && e.stack ? e.stack : e}\n`);
    process.exitCode = 1;
  }
);
