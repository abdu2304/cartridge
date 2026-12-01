## Cartridge 0.9.101 · Port Saves Kept Safe

### Fixed
- **Save Sync waits while Triforce or Longshot is open.** Cartridge never touches a game's saves while it runs, but it didn't see these two ports' games running, because they start their game as a separate program. Now it does, so a sync can't land in the middle of a play session.
- **Triforce's old save folder is left alone.** Newer Triforce versions move it themselves, and syncing it could have brought it back on your other devices.

### Checked
- **Port saves follow you between Cartridges.** With Cartridge Save Sync or Syncthing, each port's saves sync with the same port on your other devices, in their own place, so Longshot's and Triforce's saves never mix.
