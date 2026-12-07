const mongoose = require("mongoose");
const UserModel = require("../models/UserModel");
const jwt = require("jsonwebtoken");

const AuthMiddleware = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        const bearerToken = authHeader && authHeader.startsWith("Bearer ")
            ? authHeader.split(" ")[1]
            : null;
        const token = (bearerToken && bearerToken !== "null" && bearerToken !== "undefined")
            ? bearerToken
            : req.cookies.token;

        if (!token) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const user = await UserModel.findById(decoded.id);
        if (!user) {
            return res.status(401).json({
                message: "Unauthorized: User not found"
            });
        }

        req.user = user;
        next();
    } catch (err) {
        if (err.name === "TokenExpiredError" || err.name === "JsonWebTokenError") {
            return res.status(401).json({
                message: "Unauthorized: Invalid or expired token"
            });
        }
        console.log("error AuthMiddleware", err);
        return res.status(500).json({
            message: "Error AuthMiddleware",
            error: err.message
        });
    }
}

module.exports = AuthMiddleware;