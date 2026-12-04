# Branch-and-Bound Explorer

An interactive web app that shows, step by step, how the Branch-and-Bound algorithm solves an Integer Programming problem.

**Default problem**

```
Maximize   z = 8x1 + 11x2
subject to 5x1 + 7x2 <= 40
           4x1 + 2x2 <= 24
           x1, x2 >= 0 and integer
```

LP relaxation: x = (4.889, 2.222), z = 63.556
Optimal integer solution: x = (1, 5), z* = 63 (11 nodes explored with depth-first search)

## Features
1. **Problem formulation**: shows the objective and constraints. You can edit them with the Edit button.
2. **LP relaxation**: solved with a two-phase simplex method written from scratch, with slack and binding constraints shown.
3. **Branch-and-Bound**: branching, bounding and pruning (by bound and by infeasibility). You can choose:
   - node selection: depth-first, best-bound or breadth-first
   - branching variable: most fractional or first fractional
   - which child to explore first: up or down
4. **Interactive search tree**: built dynamically as the algorithm runs. Click any node to see its subproblem, LP solution and the decision made there. The feasible-region plot highlights that node's subregion.
5. **Final results**: optimal integer solution, objective value, number of explored nodes and pruning statistics.

Controls: **Step** (or the → / Space keys), **Auto-play**, **Solve all**, **Reset**.

## Files
| File | Purpose |
|---|---|
| `index.html` | Page layout |
| `style.css` | Styling |
| `solver.js` | Simplex LP solver and Branch-and-Bound engine (no libraries) |
| `app.js` | User interface: tree drawing, inspector, plot, log |

## Running locally
Open `index.html` in any browser. No build step and no dependencies.

## Deploying with GitHub Pages
1. Create a new **public** repository on GitHub.
2. Upload all files to the root of the repository's `main` branch.
3. Go to **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, then branch `main` and folder `/ (root)`, and click Save.
4. After a minute or two, the site will be live at `https://<your-username>.github.io/<repo-name>/`.
