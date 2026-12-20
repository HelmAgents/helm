# Local settings

`config/local.json` holds the settings only the owner's machine has: the launchpad factory the token launches from and
how the token's fees are divided between the owner wallet and the burn pot. It is ignored by git. The token deploy
script and the fork rehearsal read it and refuse to run without it.

```json
{
  "launchFactory": "0x...",
  "shares": { "owner": 0, "burn": 0 }
}
```

The two shares are basis points and must add up to 10,000.

`config/words.local.json` (also ignored) can add owner-only words to the forbidden-words test.
