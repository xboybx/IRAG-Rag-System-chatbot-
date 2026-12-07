import { createSlice, createAsyncThunk, PayloadAction } from "@reduxjs/toolkit";
import axios from "axios";
import axiosInstance from "../axiosInstance";

// Define User Interface
export interface User {
    _id: string;
    name: string;
    email: string;
}

// Define Auth State Interface
interface AuthState {
    user: User | null;
    token: string | null; // Access Token (Short Lived)
    isAuthenticated: boolean;
    isCheckingAuth: boolean; // New state for initial auth check
    isLoading: boolean;
    isError: boolean;
    errorMessage: string;
}

const initialState: AuthState = {
    user: null,
    token: null,
    isAuthenticated: false,
    isCheckingAuth: true, // Start as true
    isLoading: false,
    isError: false,
    errorMessage: "",
};


const REFRESH_TOKEN_KEY = 'irag_refresh_token';

const saveRefreshToken = (token?: string | null) => {
    if (typeof window !== 'undefined' && token) {
        localStorage.setItem(REFRESH_TOKEN_KEY, token);
    }
};

const getStoredRefreshToken = () => {
    if (typeof window !== 'undefined') {
        return localStorage.getItem(REFRESH_TOKEN_KEY);
    }
    return null;
};

const clearStoredRefreshToken = () => {
    if (typeof window !== 'undefined') {
        localStorage.removeItem(REFRESH_TOKEN_KEY);
    }
};

// --- Async Thunks ---

// Register User
export const registerUser = createAsyncThunk(
    "auth/registerUser",
    async (userData: any, { rejectWithValue }) => {
        try {
            const response = await axios.post(`/api/user/register`, userData, { withCredentials: true });
            saveRefreshToken(response.data?.long_lived_Token);
            return response.data;
        } catch (error: any) {
            return rejectWithValue(error.response?.data?.message || "Registration failed");
        }
    }
);

// Login User
export const loginUser = createAsyncThunk(
    "auth/loginUser",
    async (userData: any, { rejectWithValue }) => {
        try {
            const response = await axios.post(`/api/user/login`, userData, { withCredentials: true });
            saveRefreshToken(response.data?.long_lived_Token);
            return response.data;
        } catch (error: any) {
            return rejectWithValue(error.response?.data?.message || "Login failed");
        }
    }
);

// Logout User
export const logoutUser = createAsyncThunk(
    "auth/logoutUser",
    async (_, { rejectWithValue }) => {
        try {
            if (typeof window !== 'undefined') {
                sessionStorage.removeItem('irag_pending_input');
                sessionStorage.removeItem('irag_redirect_after_login');
            }
            clearStoredRefreshToken();
            await axios.post(`/api/user/logout`, {}, { withCredentials: true });
            return true;
        } catch (error: any) {
            return rejectWithValue(error.response?.data?.message || "Logout failed");
        }
    }
);

// Check Auth (Get Current User / Refresh)
// This first tries to refresh the token, then gets the user
export const checkAuth = createAsyncThunk(
    "auth/checkAuth",
    async (_, { rejectWithValue }) => {
        try {
            const storedRefreshToken = getStoredRefreshToken();
            // First, try to refresh the token using the HttpOnly cookie (or stored refresh token fallback)
            const refreshResponse = await axios.post(
                `/api/user/refresh`,
                storedRefreshToken ? { refreshToken: storedRefreshToken } : {},
                { withCredentials: true }
            );

            saveRefreshToken(refreshResponse.data?.long_lived_Token);
            const newToken = refreshResponse.data.short_lived_Token;
            const user = refreshResponse.data.user;

            return {
                user,
                short_lived_Token: newToken
            };
        } catch (error: any) {
            if (axios.isAxiosError(error)) {
                // 400 or 401 means no valid session token was found (user is a guest)
                if (error.response?.status === 400 || error.response?.status === 401) {
                    clearStoredRefreshToken();
                    return rejectWithValue("No active session");
                }
                return rejectWithValue(error.response?.data?.message || "Session check failed");
            }
            return rejectWithValue("Session check failed");
        }
    }
);

const userSlice = createSlice({
    name: "auth",
    initialState,
    reducers: {
        clearError: (state) => {
            state.isError = false;
            state.errorMessage = "";
        },
        // Manually set token if needed (e.g. from local storage if we used that)
        setToken: (state, action: PayloadAction<string>) => {
            state.token = action.payload;
        }
    },
    extraReducers: (builder) => {
        // Register
        builder.addCase(registerUser.pending, (state) => {
            state.isLoading = true;
            state.isError = false;
            state.errorMessage = "";
        });
        builder.addCase(registerUser.fulfilled, (state, action) => {
            state.isLoading = false;
            state.isError = false;
            state.errorMessage = "";
            state.user = action.payload.user;
            state.token = action.payload.short_lived_Token;
            state.isAuthenticated = true;

        });
        builder.addCase(registerUser.rejected, (state, action) => {
            state.isLoading = false;
            state.isError = true;
            state.errorMessage = action.payload as string;
        });

        // Login
        builder.addCase(loginUser.pending, (state) => {
            state.isLoading = true;
            state.isError = false;
            state.errorMessage = "";
        });
        builder.addCase(loginUser.fulfilled, (state, action) => {
            state.isLoading = false;
            state.isError = false;
            state.errorMessage = "";
            state.user = action.payload.user;
            state.token = action.payload.short_lived_Token;
            state.isAuthenticated = true;
        });
        builder.addCase(loginUser.rejected, (state, action) => {
            state.isLoading = false;
            state.isError = true;
            state.errorMessage = action.payload as string;
        });

        // Logout
        builder.addCase(logoutUser.fulfilled, (state) => {
            state.user = null;
            state.token = null;
            state.isAuthenticated = false;
            state.isError = false;
            state.errorMessage = "";
        });
        builder.addCase(logoutUser.rejected, (state) => {
            state.user = null;
            state.token = null;
            state.isAuthenticated = false;
            state.isError = false;
            state.errorMessage = "";
        });

        // Check Auth
        builder.addCase(checkAuth.pending, (state) => {
            state.isCheckingAuth = true; // Use separate loading state
        });
        builder.addCase(checkAuth.fulfilled, (state, action) => {
            state.isCheckingAuth = false;
            state.user = action.payload.user;
            if (action.payload.short_lived_Token) {
                state.token = action.payload.short_lived_Token;
            }
            state.isAuthenticated = true;
        });
        builder.addCase(checkAuth.rejected, (state) => {
            state.isCheckingAuth = false;
            state.isAuthenticated = false;
            state.user = null;
            state.token = null;
        });

        // Fetch Current User
        builder.addCase(fetchCurrentUser.pending, (state) => {
            state.isLoading = true;
        });
        builder.addCase(fetchCurrentUser.fulfilled, (state, action) => {
            state.isLoading = false;
            state.user = action.payload.user;
            state.isAuthenticated = true;
        });
        builder.addCase(fetchCurrentUser.rejected, (state, action) => {
            state.isLoading = false;
            state.isError = true;
            state.errorMessage = action.payload as string;
        });
    },
});

// Fetch Current User (Directly from /me) //For Profile
export const fetchCurrentUser = createAsyncThunk(
    "auth/fetchCurrentUser",
    async (_, { rejectWithValue }) => {
        try {
            const response = await axiosInstance.get(`/user/me`);
            return response.data;
        } catch (error: any) {
            return rejectWithValue(error.response?.data?.message || "Failed to fetch user data");
        }
    }
);

export const { clearError, setToken } = userSlice.actions;
export default userSlice.reducer;
