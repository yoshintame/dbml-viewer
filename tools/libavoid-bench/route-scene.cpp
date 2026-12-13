#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#include "libavoid/libavoid.h"

struct Rect {
  double x, y, width, height;
};

struct Pin {
  int shape;
  unsigned int classId;
  double y;
  bool left;
};

struct Connector {
  int sourceShape;
  unsigned int sourceClass;
  int targetShape;
  unsigned int targetClass;
};

struct Params {
  double buffer, nudging, segment, crossing, shared;
  int nudgeShapes, touchingColinear, unifying;
};

using Clock = std::chrono::steady_clock;

static double millisSince(Clock::time_point start) {
  return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

int main(int argc, char **argv) {
  if (argc < 3) {
    std::cerr << "usage: route-scene <scene.txt> <repeat> [nudgeCommonEndPoint 0|1]\n";
    return 2;
  }
  std::ifstream input(argv[1]);
  int repeat = std::atoi(argv[2]);
  bool nudgeCommon = argc > 3 && std::atoi(argv[3]) != 0;
  Params params{};
  std::vector<Rect> rects;
  std::vector<Pin> pins;
  std::vector<Connector> connectors;
  std::string line;
  while (std::getline(input, line)) {
    std::istringstream stream(line);
    std::string kind;
    stream >> kind;
    if (kind == "P") {
      stream >> params.buffer >> params.nudging >> params.segment >> params.crossing >> params.shared >>
          params.nudgeShapes >> params.touchingColinear >> params.unifying;
    } else if (kind == "S") {
      Rect rect{};
      stream >> rect.x >> rect.y >> rect.width >> rect.height;
      rects.push_back(rect);
    } else if (kind == "I") {
      Pin pin{};
      std::string side;
      stream >> pin.shape >> pin.classId >> pin.y >> side;
      pin.left = side == "L";
      pins.push_back(pin);
    } else if (kind == "C") {
      Connector connector{};
      stream >> connector.sourceShape >> connector.sourceClass >> connector.targetShape >> connector.targetClass;
      connectors.push_back(connector);
    }
  }

  double setupMs = 0, processMs = 0, readMs = 0, deleteMs = 0;
  size_t points = 0;
  for (int run = 0; run < repeat; ++run) {
    auto setupAt = Clock::now();
    auto *router = new Avoid::Router(Avoid::OrthogonalRouting);
    router->setRoutingParameter(Avoid::shapeBufferDistance, params.buffer);
    router->setRoutingParameter(Avoid::idealNudgingDistance, params.nudging);
    router->setRoutingParameter(Avoid::segmentPenalty, params.segment);
    router->setRoutingParameter(Avoid::crossingPenalty, params.crossing);
    router->setRoutingParameter(Avoid::fixedSharedPathPenalty, params.shared);
    router->setRoutingOption(Avoid::nudgeOrthogonalSegmentsConnectedToShapes, params.nudgeShapes != 0);
    router->setRoutingOption(Avoid::nudgeSharedPathsWithCommonEndPoint, nudgeCommon);
    router->setRoutingOption(Avoid::nudgeOrthogonalTouchingColinearSegments, params.touchingColinear != 0);
    router->setRoutingOption(Avoid::performUnifyingNudgingPreprocessingStep, params.unifying != 0);
    std::vector<Avoid::ShapeRef *> shapes;
    for (const auto &rect : rects) {
      Avoid::Rectangle polygon(Avoid::Point(rect.x, rect.y), Avoid::Point(rect.x + rect.width, rect.y + rect.height));
      shapes.push_back(new Avoid::ShapeRef(router, polygon));
    }
    for (const auto &pin : pins) {
      auto *shapePin = new Avoid::ShapeConnectionPin(shapes[pin.shape], pin.classId, pin.left ? 0.0 : 1.0, pin.y, true,
                                                     0.0, pin.left ? Avoid::ConnDirLeft : Avoid::ConnDirRight);
      shapePin->setExclusive(false);
    }
    std::vector<Avoid::ConnRef *> refs;
    for (const auto &connector : connectors)
      refs.push_back(new Avoid::ConnRef(router, Avoid::ConnEnd(shapes[connector.sourceShape], connector.sourceClass),
                                        Avoid::ConnEnd(shapes[connector.targetShape], connector.targetClass)));
    setupMs += millisSince(setupAt);

    auto processAt = Clock::now();
    router->processTransaction();
    processMs += millisSince(processAt);

    auto readAt = Clock::now();
    points = 0;
    for (auto *ref : refs) points += ref->displayRoute().size();
    readMs += millisSince(readAt);

    auto deleteAt = Clock::now();
    delete router;
    deleteMs += millisSince(deleteAt);
  }

  std::printf("{\"repeat\":%d,\"shapes\":%zu,\"connectors\":%zu,\"setupMs\":%.3f,\"processMs\":%.3f,\"readMs\":%.3f,\"deleteMs\":%.3f,\"points\":%zu}\n",
              repeat, rects.size(), connectors.size(), setupMs / repeat, processMs / repeat, readMs / repeat,
              deleteMs / repeat, points);
  return 0;
}
