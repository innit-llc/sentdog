import { startProductStats } from "./lib/product-stats";
import { whenAllowed } from "./lib/privacy-choices";

whenAllowed(() => startProductStats());
