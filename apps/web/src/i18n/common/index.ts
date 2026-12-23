import { createContext, useContext } from 'react';
import { en } from './en';

/** English for whoever stands on a page that has nothing else. */
export const CommonContext = createContext(en);
export const useCommon = (): typeof en => useContext(CommonContext);
