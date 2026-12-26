import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";

function Router() {
  return (
    <Switch>
      <Route path={"/"} component={Home} />
      <Route path={"/market"} component={Home} />
      <Route path={"/orderblock"} component={Home} />
      <Route path={"/algolab"} component={Home} />
      <Route path={"/analyze"} component={Home} />
      <Route path={"/analyze/:symbol"} component={Home} />
      <Route path={"/screener"} component={Home} />
      <Route path={"/macro"} component={Home} />
      <Route path={"/strategies"} component={Home} />
      <Route path={"/agent"} component={Home} />
      <Route path={"/paper"} component={Home} />
      <Route path={"/shadow"} component={Home} />
      <Route path={"/intelligence"} component={Home} />
      <Route path={"/research"} component={Home} />
      <Route path={"/404"} component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
