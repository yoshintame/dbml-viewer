#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <map>
#include <numeric>
#include <random>
#include <set>
#include <sstream>
#include <string>
#include <vector>

#include "libdialect/graphs.h"
#include "libdialect/hola.h"
#include "libdialect/opts.h"

struct InNode { double w = 0, h = 0; bool seen = false; };

static int findRoot(std::vector<int> &p, int x) {
    while (p[x] != x) { p[x] = p[p[x]]; x = p[x]; }
    return x;
}

int main(int argc, char **argv) {
    unsigned seed = 1;
    double gap = 80;
    double iel = 0;
    double padding = -1;
    bool verbose = false;
    for (int i = 1; i < argc; ++i) {
        std::string a = argv[i];
        if (a == "--seed" && i + 1 < argc) seed = (unsigned)std::strtoul(argv[++i], nullptr, 10);
        else if (a == "--gap" && i + 1 < argc) gap = std::strtod(argv[++i], nullptr);
        else if (a == "--iel" && i + 1 < argc) iel = std::strtod(argv[++i], nullptr);
        else if (a == "--padding" && i + 1 < argc) padding = std::strtod(argv[++i], nullptr);
        else if (a == "-v") verbose = true;
        else { std::cerr << "usage: hola-cli [--seed N] [--gap PX] [--iel PX] [--padding SCALAR] [-v] < graph.txt\n"; return 2; }
    }

    std::vector<InNode> nodes;
    std::set<std::pair<int, int>> edgeSet;
    std::string line;
    int lineNo = 0, selfLoops = 0, dupEdges = 0;
    std::vector<std::pair<int, int>> rawEdges;
    while (std::getline(std::cin, line)) {
        ++lineNo;
        std::istringstream ss(line);
        std::string kind;
        if (!(ss >> kind) || kind[0] == '#') continue;
        if (kind == "N") {
            long id; double w, h;
            if (!(ss >> id >> w >> h) || id < 0 || w <= 0 || h <= 0) {
                std::cerr << "bad node line " << lineNo << "\n"; return 1;
            }
            if ((size_t)id >= nodes.size()) nodes.resize(id + 1);
            nodes[id].w = w; nodes[id].h = h; nodes[id].seen = true;
        } else if (kind == "E") {
            long s, t;
            if (!(ss >> s >> t) || s < 0 || t < 0) { std::cerr << "bad edge line " << lineNo << "\n"; return 1; }
            rawEdges.push_back({(int)s, (int)t});
        } else {
            std::cerr << "unknown line " << lineNo << "\n"; return 1;
        }
    }
    int n = (int)nodes.size();
    for (int i = 0; i < n; ++i)
        if (!nodes[i].seen) { std::cerr << "missing node id " << i << "\n"; return 1; }
    for (auto &e : rawEdges) {
        if (e.first >= n || e.second >= n) { std::cerr << "edge references unknown node\n"; return 1; }
        if (e.first == e.second) { ++selfLoops; continue; }
        std::pair<int, int> k = {std::min(e.first, e.second), std::max(e.first, e.second)};
        if (!edgeSet.insert(k).second) ++dupEdges;
    }

    std::vector<int> parent(n);
    std::iota(parent.begin(), parent.end(), 0);
    for (auto &e : edgeSet) parent[findRoot(parent, e.first)] = findRoot(parent, e.second);
    std::map<int, std::vector<int>> compMap;
    for (int i = 0; i < n; ++i) compMap[findRoot(parent, i)].push_back(i);
    std::vector<std::vector<int>> comps;
    for (auto &kv : compMap) comps.push_back(kv.second);

    std::vector<double> cx(n, 0), cy(n, 0);
    std::mt19937 rng(seed);
    auto t0 = std::chrono::steady_clock::now();

    struct Box { double x, X, y, Y; };
    std::vector<Box> boxes;
    for (auto &comp : comps) {
        dialect::Graph G;
        std::map<int, dialect::Node_SP> local;
        double spread = 100.0 * std::sqrt((double)comp.size()) + 200.0;
        std::uniform_real_distribution<double> U(-spread, spread);
        for (int id : comp)
            local[id] = iel > 0 ? G.addNode(U(rng), U(rng), iel / 2, iel / 2)
                                : G.addNode(U(rng), U(rng), nodes[id].w, nodes[id].h);
        if (iel > 0) {
            G.getIEL();
            for (int id : comp) local[id]->setDims(nodes[id].w, nodes[id].h);
        }
        for (auto &e : edgeSet)
            if (local.count(e.first)) G.addEdge(local[e.first], local[e.second]);
        if (comp.size() > 1) {
            dialect::HolaOpts opts;
            if (padding >= 0) opts.nodePaddingScalar = padding;
            dialect::doHOLA(G, opts);
        }
        Box b{1e300, -1e300, 1e300, -1e300};
        for (int id : comp) {
            Avoid::Point c = local[id]->getCentre();
            cx[id] = c.x; cy[id] = c.y;
            b.x = std::min(b.x, c.x - nodes[id].w / 2); b.X = std::max(b.X, c.x + nodes[id].w / 2);
            b.y = std::min(b.y, c.y - nodes[id].h / 2); b.Y = std::max(b.Y, c.y + nodes[id].h / 2);
        }
        boxes.push_back(b);
    }

    std::vector<size_t> order(comps.size());
    std::iota(order.begin(), order.end(), 0);
    std::stable_sort(order.begin(), order.end(), [&](size_t a, size_t b) {
        return (boxes[a].Y - boxes[a].y) > (boxes[b].Y - boxes[b].y);
    });
    double totalArea = 0, maxW = 0;
    for (auto &b : boxes) {
        totalArea += (b.X - b.x + gap) * (b.Y - b.y + gap);
        maxW = std::max(maxW, b.X - b.x);
    }
    double rowLimit = std::max(maxW, 1.5 * std::sqrt(totalArea));
    double penX = 0, penY = 0, rowH = 0;
    for (size_t k : order) {
        Box &b = boxes[k];
        double w = b.X - b.x, h = b.Y - b.y;
        if (penX > 0 && penX + w > rowLimit) { penX = 0; penY += rowH + gap; rowH = 0; }
        double dx = penX - b.x, dy = penY - b.y;
        for (int id : comps[k]) { cx[id] += dx; cy[id] += dy; }
        penX += w + gap;
        rowH = std::max(rowH, h);
    }

    auto t1 = std::chrono::steady_clock::now();
    for (int i = 0; i < n; ++i) std::cout << i << " " << cx[i] << " " << cy[i] << "\n";
    if (verbose) {
        std::cerr << "nodes=" << n << " edges=" << edgeSet.size() << " components=" << comps.size()
                  << " dropped_self_loops=" << selfLoops << " dropped_duplicate_edges=" << dupEdges
                  << " layout_ms=" << std::chrono::duration_cast<std::chrono::milliseconds>(t1 - t0).count()
                  << "\n";
    }
    return 0;
}
